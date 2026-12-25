/**
 * E2E: планшет «Ресепшен» и телефоны у него (docs/RECEPTION_DESK.md).
 * - администратор платформы включает раздел, до этого владелец его не видит; владелец подключает планшет по коду и отмечает мастера;
 * - новый человек наводит камеру, и планшет его не ждёт: им тут же пользуется следующий; вошедший нажимает «Продолжить на планшете» и встаёт в очередь
 *   на планшете под своим именем, на своём языке; ответ на «Встать в очередь» потерялся — место одно; никто не касается экрана — он закрывается сам;
 * - QR и список мастеров не называют клиентов, услуги и номера;
 * - мастер открывает рабочий экран со своего телефона, выбрав число с планшета; с чужим числом экран не откроется; история пишет «на ресепшене»;
 * - «Не подошёл», а человек у мастера: «Я у мастера» с телефона сразу видно владельцу;
 * - ключ планшета не открывает ничего, кроме /api/reception, чужой Origin получает отказ; снятие человека и отключение планшета действуют со следующей команды;
 * - без связи планшет прячет QR и говорит об этом сам; через 3 минуты без действий рабочий экран закрывается сам.
 *
 * Нужны локальный стек и DESK_PIN_SECRET (одноразовое значение) у сервера и у запуска; без него раздела нет, и спека пропускается.
 * E2E_SHOTS_DIR=<dir>: экраны планшета, ноутбука и телефона.
 */
import { createClient } from '@supabase/supabase-js';

import { createSessionCookies } from './authHelpers';
import { expect, test, waitForHydration, type Browser, type Page } from './fixtures';
import { businessDate, publishedWeek } from './flows';
import { getBaseUrl, readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('reception.spec.ts', ['E2E_TEST_PASSWORD', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'E2E_TEST_SUPER_ADMIN_EMAIL']);
// eslint-disable-next-line playwright/no-skipped-test
test.skip(!process.env.DESK_PIN_SECRET, 'reception.spec.ts needs DESK_PIN_SECRET (a throwaway value, local stack only)');

// Over 4 minutes of it are the screens that close by themselves, waited for in full, and about one more the connection that hangs.
test.describe.configure({ mode: 'serial', timeout: 1_200_000 });

const PHONE = '+996700000512';
const TABLET = [['tablet', 1180, 820], ['tablet-tall', 820, 1180], ['laptop', 1366, 768], ['phone', 375, 812]] as const;
const HAND = [['phone', 375, 812], ['small', 320, 640]] as const;
const supabaseUrl = () => process.env.E2E_SUPABASE_AUTH_URL || readRequiredEnv('NEXT_PUBLIC_SUPABASE_URL');

async function createSalon() {
    const admin = createClient(supabaseUrl(), readRequiredEnv('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
    const tag = Date.now();
    const insert = async (table: string, row: Record<string, unknown>): Promise<string> => {
        const { data, error } = await admin.from(table).insert(row).select('*').single();
        if (error) throw new Error(`E2E ${table}: ${error.message}`);
        return String((data as { id?: string }).id ?? '');
    };
    const role = async (key: string) => {
        const { data, error } = await admin.from('roles').select('id').eq('key', key).single();
        if (error) throw new Error(`E2E roles: ${error.message}`);
        return data.id as string;
    };
    // `name` null: somebody who has just signed in for the first time, and nothing is known about them yet.
    const account = async (person: string, name: string | null, phone: string | null = null) => {
        const email = `e2e-reception-${person}-${tag}@kezek.test`;
        const { data, error } = await admin.auth.admin.createUser({ email, password: readRequiredEnv('E2E_TEST_PASSWORD'), email_confirm: true, ...(name ? { user_metadata: { full_name: name } } : {}) });
        if (error || !data.user) throw new Error(`E2E account: ${error?.message}`);
        const profile = await admin.from('profiles').upsert({ id: data.user.id, full_name: name, phone });
        if (profile.error) throw new Error(`E2E profile: ${profile.error.message}`);
        return { id: data.user.id, email, name };
    };
    const number = (first: string) => `+996${first}${String(tag).slice(-6)}`;
    const owner = await account('owner', 'E2E Хозяйка');
    const master = await account('master', 'E2E Айгуль');
    const client = await account('client', 'Бегимай E2E', number('701'));
    const newcomer = await account('newcomer', null);
    // Any mode but «Выключена» lets people join at the tablet; from their own phones the clients of this salon cannot.
    const biz = await insert('businesses', { name: 'E2E Салон с ресепшеном', slug: `e2e-reception-${tag}`, tz: 'Asia/Bishkek', is_approved: true, owner_id: owner.id, branch_limit: 1, walk_in_queue_mode: 'staff', walk_in_requires_shift: false });
    await insert('user_roles', { user_id: owner.id, biz_id: biz, role_id: await role('owner') });
    await insert('user_roles', { user_id: master.id, biz_id: biz, role_id: await role('staff') });
    const intervals = [{ start: '00:00', end: '23:59' }];
    const branch = await insert('branches', { biz_id: biz, name: 'E2E Зал', address: 'Бишкек, ул. Тестовая, 5', is_active: true });
    const serviceOf = (name: string, price: number) => insert('services', { biz_id: biz, branch_id: branch, name_ru: name, duration_min: 15, price_from: price, price_to: price, active: true });
    const service = await serviceOf('Секретная услуга', 777);
    const second = await serviceOf('Другая услуга', 555);
    for (let day = 0; day < 7; day++) await insert('branch_working_hours', { biz_id: biz, branch_id: branch, day_of_week: day, intervals, breaks: [] });
    const masterOf = async (name: string, userId: string | null) => {
        const id = await insert('staff', { biz_id: biz, branch_id: branch, user_id: userId, full_name: name, is_active: true, percent_master: 60, percent_salon: 40 });
        await insert('staff_branch_assignments', { biz_id: biz, staff_id: id, branch_id: branch, valid_from: '2026-01-01' });
        for (const performed of [service, second]) await insert('service_staff', { service_id: performed, staff_id: id, is_active: true });
        await insert('staff_schedule_versions', publishedWeek({ biz_id: biz, branch_id: branch, staff_id: id }, intervals));
        return id;
    };
    const staff = await masterOf('E2E Айгуль', master.id);
    const other = await masterOf('E2E Нурлан', null);
    const start = Math.floor(Date.now() / 3_600_000 - 25) * 3_600_000;
    const visit = (staffId: string, name: string, later = 0) => insert('bookings', {
        biz_id: biz, branch_id: branch, service_id: service, staff_id: staffId, client_name: name, client_phone: PHONE, status: 'confirmed', source: 'dashboard',
        start_at: new Date(start + later).toISOString(), end_at: new Date(start + later + 30 * 60_000).toISOString(),
    });
    const past = await visit(other, 'E2E Тайный Гость');
    // Within the same hour, so on the same day.
    const absent = await visit(other, 'E2E Пропавший Гость', 30 * 60_000);
    await visit(staff, 'E2E Своя Гостья');
    return { admin, biz, branch, owner, master, client, newcomer, newNumber: number('702'), past, absent, pastDay: new Date(start).toLocaleDateString('en-CA', { timeZone: 'Asia/Bishkek' }) };
}

async function signedIn(browser: Browser, email: string) {
    const context = await browser.newContext({ baseURL: getBaseUrl() });
    await context.addCookies(await createSessionCookies(email));
    return context.newPage();
}

/** A phone of its own: nobody is signed in on it yet. */
async function phoneOf(browser: Browser, locale: 'ru' | 'ky' = 'ru') {
    const context = await browser.newContext({ baseURL: getBaseUrl(), viewport: { width: 375, height: 812 } });
    await speak(context, locale);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    return page;
}
const speak = (context: ReturnType<Page['context']>, locale: 'ru' | 'ky' | 'en') => context.addCookies([{ name: 'kezek_lang', value: locale, url: getBaseUrl() }]);

async function open(page: Page, path: string) {
    await page.goto(path);
    await waitForHydration(page);
}

async function shots(page: Page, name: string, sizes: ReadonlyArray<readonly [string, number, number]> = TABLET) {
    const dir = process.env.E2E_SHOTS_DIR;
    const before = page.viewportSize();
    for (const [size, width, height] of sizes) {
        await page.setViewportSize({ width, height });
        if (dir) await page.screenshot({ path: `${dir}/${name}-${size}.png`, fullPage: true });
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(wide, `${name} ${size}: шире экрана`).toBeLessThanOrEqual(0);
    }
    if (before) await page.setViewportSize(before);
}

/** The camera of the phone: the link behind the QR the tablet shows this second, and the number that stands next to it. */
async function scan(phone: Page, tablet: Page): Promise<{ code: string; number: string }> {
    await expect(tablet.getByTestId('reception-qr')).toBeVisible({ timeout: 60_000 });
    const shown = await tablet.evaluate(() => ({
        code: document.querySelector('[data-testid="reception-qr"]')?.getAttribute('data-code') ?? '',
        number: document.querySelector('[data-testid="reception-number"]')?.textContent?.replace(/\D/g, '') ?? '',
    }));
    await open(phone, `/q/${shown.code}`);
    return shown;
}

/** «Продолжить на планшете», and the number of the screen the tablet has opened: only the answer to the tablet holds it. */
async function goOn(phone: Page, tablet: Page): Promise<string> {
    const opened = openedAs(tablet, 'client');
    await phone.getByTestId('desk-phone-continue').click();
    await expect(tablet.getByTestId('reception-client')).toBeVisible({ timeout: 60_000 });
    return opened;
}
async function openedAs(tablet: Page, as: 'client' | 'work'): Promise<string> {
    const answer = await tablet.waitForResponse(async (response) => response.url().endsWith('/api/reception/door') && (await response.text()).includes(`"as":"${as}"`), { timeout: 60_000 });
    return ((await answer.json()) as { data: { opened: { id: string } } }).data.opened.id;
}

/** Opens the work screen from the phone of a person and returns the number of the opening. */
async function openWork(phone: Page, tablet: Page): Promise<string> {
    const { number } = await scan(phone, tablet);
    const opened = openedAs(tablet, 'work');
    await phone.getByTestId('desk-phone-number-choice').filter({ hasText: number }).click();
    await expect(tablet.getByTestId('reception-open')).toBeVisible({ timeout: 60_000 });
    await expect(phone.getByTestId('desk-phone')).toHaveAttribute('data-screen', 'workOpen', { timeout: 30_000 });
    return opened;
}

async function confirmMove(page: Page) {
    await page.getByTestId('move-sheet').getByLabel('Клиент знает о переносе и согласен').check();
    await page.getByTestId('move-confirm').click();
    await expect(page.getByTestId('move-sheet')).toBeHidden({ timeout: 20_000 });
}

test('ресепшен: планшет, телефоны клиентов, рабочий экран, день владельца', async ({ browser }) => {
    const salon = await createSalon();
    const owner = await signedIn(browser, salon.owner.email);
    // The tablet of the salon: no account in this browser, at any moment.
    const tablet = await (await browser.newContext({ baseURL: getBaseUrl(), viewport: { width: 1180, height: 820 } })).newPage();
    for (const page of [owner, tablet]) page.setDefaultTimeout(60_000);
    const master = await phoneOf(browser);
    await master.context().addCookies(await createSessionCookies(salon.master.email));
    const client = await phoneOf(browser);
    await client.context().addCookies(await createSessionCookies(salon.client.email));
    const newcomer = await phoneOf(browser, 'ky');
    const origin = new URL(getBaseUrl()).origin;
    const door = tablet.getByTestId('reception-door');

    await test.step('раздел включает администратор платформы', async () => {
        await open(owner, '/dashboard/reception');
        await expect(owner).toHaveURL(/\/dashboard$/, { timeout: 60_000 });
        await expect(owner.getByRole('link', { name: 'Ресепшен', exact: true })).toHaveCount(0);
        const platform = await signedIn(browser, readRequiredEnv('E2E_TEST_SUPER_ADMIN_EMAIL'));
        await open(platform, `/admin/businesses/${salon.biz}`);
        const card = platform.getByTestId('admin-business-reception');
        await card.getByRole('button').click({ timeout: 60_000 });
        await expect(card).toContainText('Включён', { timeout: 30_000 });
    });

    await test.step('владелец подключает планшет по коду', async () => {
        await open(tablet, '/reception');
        await tablet.getByRole('button', { name: 'Показать код' }).click();
        const shown = tablet.getByTestId('reception-code');
        await expect(shown).toBeVisible({ timeout: 30_000 });
        const code = (await shown.innerText()).trim();
        await shots(tablet, 'connect');

        await open(owner, '/dashboard/reception');
        const section = owner.getByTestId('reception-owner');
        await section.getByRole('button', { name: 'Подключить планшет' }).click();
        const form = section.getByTestId('reception-connect-form');
        await form.getByLabel('Код с экрана планшета').fill(code);
        await form.getByLabel('Название планшета').fill('Планшет у входа');
        await form.getByRole('button', { name: 'Проверить код' }).click();
        await expect(form).toContainText('Подключить его к филиалу «E2E Зал»?', { timeout: 30_000 });
        await form.getByRole('button', { name: 'Подключить', exact: true }).click();
        await expect(section.getByTestId('reception-device')).toContainText('Планшет у входа', { timeout: 30_000 });
        await expect(door).toBeVisible({ timeout: 60_000 });
        await expect(tablet.getByTestId('reception-qr')).toBeVisible({ timeout: 30_000 });
        await expect(door).toContainText('Встать в очередь');

        const branch = owner.getByTestId('reception-branch');
        await branch.getByLabel('Добавить человека').selectOption({ label: 'E2E Айгуль' });
        await branch.getByRole('button', { name: 'Добавить', exact: true }).click();
        await expect(branch.getByRole('button', { name: 'Убрать', exact: true })).toBeVisible({ timeout: 30_000 });
    });

    await test.step('экран для зала показывает мастеров без клиентов', async () => {
        await expect(tablet.getByTestId('reception-master').filter({ hasText: 'E2E Айгуль' })).toBeVisible();
        const day = await tablet.request.get(`/api/reception/day?day=${salon.pastDay}`);
        expect(day.status()).toBe(200);
        const text = await day.text();
        expect(text).toContain('busy');
        for (const secret of ['Тайный', 'Секретная', PHONE.slice(1), salon.past]) expect(text, secret).not.toContain(secret);
        await shots(tablet, 'door');
    });

    let scanned = '';
    await test.step('новый человек наводит камеру: планшет его не ждёт', async () => {
        scanned = (await scan(newcomer, tablet)).code;
        await expect(newcomer.getByTestId('desk-phone')).toHaveAttribute('data-screen', 'signIn', { timeout: 30_000 });
        await expect(newcomer.getByTestId('desk-phone-sign-in')).toHaveAttribute('href', `/auth/sign-in?redirect=${encodeURIComponent(`/q/${scanned}`)}`);
        await shots(newcomer, 'phone-sign-in', HAND);
        await expect(tablet.getByTestId('reception-qr')).toBeVisible();
        // A link that was never on a tablet says so, and nothing else.
        await open(client, '/q/ABCDEFGHJK');
        await expect(client.getByTestId('desk-phone')).toHaveAttribute('data-screen', 'old', { timeout: 30_000 });
        await expect(client.getByTestId('desk-phone')).toContainText('Этот QR уже сменился');
    });

    let ticket = '';
    await test.step('кто уже вошёл, продолжает на планшете под своим именем', async () => {
        await scan(client, tablet);
        await expect(client.getByTestId('desk-phone')).toContainText('Здравствуйте, Бегимай', { timeout: 30_000 });
        await shots(client, 'phone-continue', HAND);
        const visit = await goOn(client, tablet);
        await expect(tablet.getByTestId('reception-client')).toContainText('Бегимай, выберите услугу');
        // The hall sees the first word of the name; the number of this screen opens no work.
        await expect(tablet.locator('body')).not.toContainText('Бегимай E2E');
        expect((await tablet.request.get(`/api/reception/bookings?day=${salon.pastDay}`, { headers: { origin, 'x-desk-unlock': visit } })).status()).toBe(423);
        await shots(tablet, 'client-services');

        // Meanwhile the new person has signed in and comes back by the same link: not a second scan, only a moment to wait.
        await newcomer.context().addCookies(await createSessionCookies(salon.newcomer.email));
        await open(newcomer, `/q/${scanned}`);
        await expect(newcomer.getByTestId('desk-phone-wait')).toHaveAttribute('data-why', 'queue.desk.busy', { timeout: 30_000 });
        await expect(newcomer.getByTestId('desk-phone-continue')).toBeDisabled();
        await shots(newcomer, 'phone-busy', HAND);

        await tablet.getByTestId('reception-services').getByText('Секретная услуга').click();
        await tablet.getByTestId('reception-next').click();
        const masters = tablet.getByTestId('reception-master-option');
        await expect(masters.first()).toContainText('Любой мастер', { timeout: 30_000 });
        await masters.filter({ hasText: 'E2E Айгуль' }).click();
        await shots(tablet, 'client-masters');
        await tablet.getByTestId('reception-join').click();
        await expect(tablet.getByTestId('reception-place')).toContainText('Вы в очереди к мастеру E2E Айгуль', { timeout: 60_000 });
        await expect(tablet.getByTestId('reception-place')).not.toContainText('Бегимай');
        await shots(tablet, 'client-place');
        await client.waitForURL(/\/cabinet\/queue\?entry=[0-9a-f-]{36}$/, { timeout: 60_000 });
        ticket = new URL(client.url()).searchParams.get('entry') ?? '';
        await expect(client.getByTestId('my-queue-ticket')).toContainText('E2E Айгуль', { timeout: 30_000 });
        const { data } = await salon.admin.from('walk_in_queue_entries').select('status, client_id, desk_device_id').eq('id', ticket).single();
        expect(data).toMatchObject({ status: 'waiting', client_id: salon.client.id });
        expect(data?.desk_device_id).toBeTruthy();
    });

    await test.step('новый человек вернулся к планшету: имя и номер один раз, место одно, хотя ответ потерялся', async () => {
        const button = newcomer.getByTestId('desk-phone-continue');
        await expect(button).toBeEnabled({ timeout: 60_000 });
        await button.click();
        await expect(newcomer.getByTestId('desk-phone-name')).toBeFocused();
        await newcomer.getByTestId('desk-phone-name').fill('Жаныл Асанова');
        await newcomer.getByTestId('desk-phone-number').fill(salon.newNumber);
        await shots(newcomer, 'phone-name-ky', HAND);
        await goOn(newcomer, tablet);
        // The tablet speaks the language of the phone that has opened it.
        await expect(tablet.getByTestId('reception-client')).toContainText('Жаныл, кызматты тандаңыз');
        await expect(tablet.locator('body')).not.toContainText('Асанова');
        await tablet.getByTestId('reception-services').getByText('Другая услуга').click();
        await tablet.getByTestId('reception-next').click();
        await expect(tablet.getByTestId('reception-join')).toBeEnabled({ timeout: 30_000 });
        await shots(tablet, 'client-masters-ky');
        // The server takes the place, its first answer is lost on the way: the tablet asks again by itself.
        let sent = 0;
        await tablet.route('**/api/reception/visit/join', async (route) => {
            sent += 1;
            if (sent > 1) return route.fallback();
            await route.fetch();
        });
        await tablet.getByTestId('reception-join').click();
        await expect(tablet.getByTestId('reception-place')).toBeVisible({ timeout: 60_000 });
        expect(sent).toBeGreaterThan(1);
        await tablet.unroute('**/api/reception/visit/join');
        await newcomer.waitForURL(/\/cabinet\/queue\?entry=/, { timeout: 60_000 });
        const places = await salon.admin.from('walk_in_queue_entries').select('id').eq('client_id', salon.newcomer.id);
        expect(places.data, JSON.stringify(places.error)).toHaveLength(1);
        const profile = await salon.admin.from('profiles').select('full_name, phone').eq('id', salon.newcomer.id).single();
        expect(profile.data).toEqual({ full_name: 'Жаныл Асанова', phone: salon.newNumber });
        // Back to the language of the tablet, and nobody is named on it.
        await tablet.getByTestId('reception-place-done').click();
        await expect(door).toContainText('Встать в очередь', { timeout: 30_000 });
        for (const secret of ['Жаныл', 'Бегимай', 'Секретная', '777', salon.newNumber.slice(1)]) await expect(tablet.locator('body')).not.toContainText(secret);
    });

    let opened = '';
    await test.step('рабочий экран: чужое число не открывает, своё открывает', async () => {
        const { code, number } = await scan(master, tablet);
        await expect(master.getByTestId('desk-phone')).toHaveAttribute('data-screen', 'work', { timeout: 30_000 });
        const numbers = master.getByTestId('desk-phone-number-choice');
        await expect(numbers).toHaveCount(3);
        await shots(master, 'phone-work', HAND);
        await numbers.filter({ hasNotText: number }).first().click();
        await expect(master.getByTestId('desk-phone-notice')).toBeVisible({ timeout: 30_000 });
        await expect(tablet.getByTestId('reception-open')).toHaveCount(0);
        // The refused code opens no work any more, and the tablet shows another one at once.
        await expect(tablet.getByTestId('reception-qr')).not.toHaveAttribute('data-code', code, { timeout: 30_000 });
        opened = await openWork(master, tablet);
        await expect(tablet.getByTestId('reception-open')).toContainText('Работает: E2E Айгуль');
        // The number of the open screen is in the memory of the page only.
        expect(await tablet.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]))).not.toContain(opened);
    });

    await test.step('отмечает приход и открывает один номер', async () => {
        await tablet.getByRole('button', { name: 'Предыдущий день' }).click();
        if (salon.pastDay !== businessDate(-1)) await tablet.getByRole('button', { name: 'Предыдущий день' }).click();
        await tablet.getByTestId('reception-booking').filter({ hasText: 'E2E Тайный Гость' }).click({ timeout: 30_000 });
        const card = tablet.getByTestId('reception-booking-card');
        await expect(card).toContainText('Секретная услуга', { timeout: 30_000 });
        await expect(card).not.toContainText(PHONE);
        await expect(card).not.toContainText('777');
        await card.getByRole('button', { name: 'Показать номер' }).click();
        await expect(card.getByTestId('reception-phone')).toContainText(PHONE, { timeout: 30_000 });
        await card.getByRole('button', { name: 'Пришёл', exact: true }).click();
        await expect(card).toContainText('на ресепшене', { timeout: 30_000 });
        await expect(card).toContainText('E2E Айгуль');
        await shots(tablet, 'booking');
        const { data } = await salon.admin.from('bookings').select('status').eq('id', salon.past).single();
        expect(data?.status).toBe('paid');
        // The history of the booking says where and who.
        const events = await salon.admin.from('booking_events').select('via, actor_id').eq('booking_id', salon.past).eq('via', 'desk');
        expect(events.data, JSON.stringify(events.error)).toContainEqual({ via: 'desk', actor_id: salon.master.id });
        await card.getByRole('button', { name: 'К записям дня' }).click();
        await tablet.getByTestId('reception-booking').filter({ hasText: 'E2E Пропавший Гость' }).click({ timeout: 30_000 });
        await card.getByRole('button', { name: 'Не пришёл', exact: true }).click({ timeout: 30_000 });
        await expect(card).toContainText('на ресепшене', { timeout: 30_000 });
        await expect.poll(async () => (await salon.admin.from('bookings').select('status').eq('id', salon.absent).single()).data?.status, { timeout: 30_000 }).toBe('no_show');
        // The sum of their own visit is written in the shift.
        await card.getByRole('button', { name: 'К записям дня' }).click();
        await tablet.getByTestId('reception-booking').filter({ hasText: 'E2E Своя Гостья' }).click({ timeout: 30_000 });
        await expect(card).toContainText('Это ваш визит', { timeout: 30_000 });
        await expect(card.getByRole('button', { name: 'Пришёл', exact: true })).toHaveCount(0);
    });

    let created = '';
    await test.step('записывает и отменяет с причиной', async () => {
        await tablet.getByRole('navigation', { name: 'Ресепшен' }).getByRole('button', { name: 'Новая запись' }).click();
        const form = tablet.getByTestId('reception-new');
        await form.getByRole('button', { name: 'Завтра', exact: true }).click({ timeout: 30_000 });
        await form.getByLabel('Мастер', { exact: true }).selectOption({ label: 'E2E Айгуль' });
        await form.getByLabel('Услуга', { exact: true }).selectOption({ index: 1 });
        await form.getByLabel('Время', { exact: true }).selectOption({ label: '10:00–10:15' }, { timeout: 30_000 });
        await form.getByLabel('Имя клиента').fill('E2E Новая Гостья');
        await shots(tablet, 'new');
        // The server books, its answer is lost on the way: the page may not call it failed, and the same press must not book twice.
        const bookings = '**/api/reception/bookings';
        let reached = 0;
        await tablet.route(bookings, async (route) => {
            if (route.request().method() !== 'POST') return route.fallback();
            reached += 1;
            await route.fetch();
        });
        await form.getByRole('button', { name: 'Записать' }).last().click();
        await expect(form.getByText(/Ответ не пришёл. Ничего не меняйте и нажмите «Записать» ещё раз/)).toBeVisible({ timeout: 30_000 });
        expect(reached).toBe(1);
        await tablet.unroute(bookings);
        const answer = tablet.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/api/reception/bookings'));
        await form.getByRole('button', { name: 'Записать' }).last().click();
        const body = await (await answer).json() as { ok: boolean; data: { booking_id: string } };
        expect(body, JSON.stringify(body)).toMatchObject({ ok: true });
        created = body.data.booking_id;
        const same = await salon.admin.from('bookings').select('id').eq('biz_id', salon.biz).eq('client_name', 'E2E Новая Гостья');
        expect(same.data).toEqual([{ id: created }]);
        const card = tablet.getByTestId('reception-booking-card');
        await expect(card).toContainText('E2E Новая Гостья', { timeout: 30_000 });
        await card.getByRole('button', { name: 'Перенести или сменить мастера' }).click();
        const sheet = tablet.getByTestId('move-sheet');
        await sheet.getByTestId('slot-grid').getByRole('radio').last().click({ timeout: 30_000 });
        await sheet.getByRole('radio', { name: 'Салон не работает в это время' }).check();
        await shots(tablet, 'move');
        const moved = tablet.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith(`/api/reception/bookings/${created}/move`));
        await confirmMove(tablet);
        expect((await moved).status()).toBe(200);
        await expect(card).toContainText('Салон не работает в это время', { timeout: 30_000 });
        await card.getByRole('button', { name: 'Отменить запись' }).click();
        const dialog = tablet.getByRole('dialog');
        await dialog.getByRole('radio').first().check();
        await dialog.getByRole('button', { name: 'Отменить запись' }).click();
        await expect(card).toContainText('Отменено', { timeout: 30_000 });
        const { data } = await salon.admin.from('booking_events').select('via, actor_id, desk_device_id').eq('booking_id', created).eq('kind', 'cancelled').single();
        expect(data).toMatchObject({ via: 'desk', actor_id: salon.master.id });
        expect(data?.desk_device_id).toBeTruthy();
    });

    await test.step('очередь: добавляет человека без телефона, зовёт, отмечает «Не подошёл»', async () => {
        await tablet.getByRole('navigation', { name: 'Ресепшен' }).getByRole('button', { name: 'Очередь' }).click();
        const screen = tablet.getByTestId('reception-open');
        await screen.getByRole('button', { name: 'Добавить в очередь' }).click({ timeout: 30_000 });
        await screen.getByRole('checkbox').first().check();
        await screen.getByRole('radio', { name: 'Имя и телефон' }).check();
        await screen.getByLabel('Имя', { exact: true }).fill('E2E Гость Очереди');
        await screen.getByRole('button', { name: 'Поставить в очередь' }).click();
        await expect(screen.getByText(/E2E Гость Очереди в очереди к мастеру/)).toBeVisible({ timeout: 30_000 });
        await shots(tablet, 'queue');
        const column = screen.getByTestId('walk-in-staff').filter({ hasText: 'E2E Айгуль' });
        await column.getByTestId('walk-in-call-next').click();
        const place = column.getByTestId('walk-in-entry').filter({ hasText: 'Бегимай' });
        await expect(place.getByText('Позвали', { exact: true })).toBeVisible({ timeout: 30_000 });
        await expect.poll(async () => (await salon.admin.from('walk_in_queue_entries').select('status').eq('id', ticket).single()).data?.status).toBe('called');
        await place.getByRole('button', { name: /^Не подошёл/ }).click();
        await expect.poll(async () => (await salon.admin.from('walk_in_queue_entries').select('status').eq('id', ticket).single()).data?.status, { timeout: 30_000 }).toBe('skipped');
    });

    await test.step('«Я у мастера» с телефона сразу видно владельцу', async () => {
        await client.getByTestId('my-queue-here').click({ timeout: 60_000 });
        await expect(client.getByTestId('my-queue-here-text')).toHaveText('Мы сообщили мастеру и владельцу, что вы у мастера.', { timeout: 30_000 });
        await shots(client, 'phone-here', HAND);
        await open(owner, '/dashboard/reception');
        const claims = owner.getByTestId('reception-claims');
        await expect(claims).toContainText('Бегимай', { timeout: 60_000 });
        await expect(claims).toContainText('отметили «Не подошёл»');
        await expect(owner.getByTestId('reception-now')).toContainText('E2E Нурлан');
        await shots(owner, 'owner');
        await open(owner, `/dashboard/reception?day=${salon.pastDay}`);
        const past = owner.getByTestId('reception-masters').getByTestId('reception-master').filter({ hasText: 'E2E Нурлан' });
        await expect(past).toContainText('Приняты: 1', { timeout: 60_000 });
        await expect(past).toContainText('не подошли: 1');
        await shots(owner, 'owner-past');
    });

    const headers = () => ({ origin, 'x-desk-unlock': opened });
    const old = async () => (await tablet.request.get(`/api/reception/bookings?day=${salon.pastDay}`, { headers: headers() })).status();
    await test.step('закрыть рабочий экран: с клавиатуры и с телефона', async () => {
        // F9 is for a laptop at the entrance.
        await tablet.keyboard.press('F9');
        await expect(door).toBeVisible();
        await expect(tablet.locator('body')).not.toContainText('E2E Новая Гостья');
        await expect.poll(old).toBe(423);
        opened = await openWork(master, tablet);
        expect(await old()).toBe(200);
        await master.getByTestId('desk-phone-close').click();
        await expect(door).toBeVisible({ timeout: 60_000 });
        expect(await old()).toBe(423);
    });

    await test.step('нет связи: планшет прячет QR, телефон говорит об этом; связь вернулась — всё само', async () => {
        const all = '**/api/reception/**';
        // Asked and never answered, like a network that hangs.
        await tablet.route(all, () => undefined);
        await expect(tablet.getByTestId('reception-no-qr')).toContainText('Нет связи', { timeout: 60_000 });
        await shots(tablet, 'no-connection');
        await tablet.unroute(all);
        await tablet.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect(tablet.getByTestId('reception-qr')).toBeVisible({ timeout: 60_000 });
        await expect(tablet.getByTestId('reception-session-failed')).toHaveCount(0);

        await scan(master, tablet);
        const ask = '**/api/queue/desk?**';
        await master.route(ask, (route) => route.abort());
        // A page that waits for nothing asks nothing: it finds out when the phone is taken out again.
        await master.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect(master.getByTestId('desk-phone-offline')).toBeVisible({ timeout: 60_000 });
        await master.unroute(ask);
        await expect(master.getByTestId('desk-phone-offline')).toHaveCount(0, { timeout: 60_000 });
    });

    await test.step('по-киргизски и по-английски: у входа — язык планшета, на рабочем экране — язык аккаунта сотрудника', async () => {
        const masterSpeaks = async (locale: 'ru' | 'ky' | 'en') => {
            const { error } = await salon.admin.from('profiles').update({ preferred_locale: locale }).eq('id', salon.master.id);
            if (error) throw new Error(`E2E locale: ${error.message}`);
            await speak(master.context(), locale);
        };
        const pick = async (name: string, title: string) => {
            await tablet.getByTestId('language-trigger').click();
            await tablet.getByRole('menuitemradio', { name }).click();
            await expect(door).toContainText(title, { timeout: 30_000 });
        };
        for (const [locale, name, title, tab, opened] of [
            ['ky', 'Кыргызча', 'Кезекке туруу', 'Жазылуулар', 'Жумуш экраны ачылды'], ['en', 'English', 'Join the queue', 'Bookings', 'The work screen is open'],
        ] as const) {
            await pick(name, title);
            await shots(tablet, `door-${locale}`);
            await masterSpeaks(locale);
            await openWork(master, tablet);
            await expect(tablet.getByTestId('reception-open')).toContainText(tab, { timeout: 30_000 });
            await expect(master.getByTestId('desk-phone')).toContainText(opened, { timeout: 30_000 });
            await shots(tablet, `work-${locale}`);
            await shots(master, `phone-work-open-${locale}`, HAND);
            await master.getByTestId('desk-phone-close').click();
            // The work screen leaves its language behind it: the tablet is back to the one of the hall.
            await expect(door).toContainText(title, { timeout: 60_000 });
        }
        await masterSpeaks('ru');
        await pick('Русский', 'Встать в очередь');
    });

    await test.step('личный аккаунт, открытый в этом браузере позже, закрывает ресепшен', async () => {
        await openWork(master, tablet);
        await tablet.context().addCookies(await createSessionCookies(salon.master.email));
        await tablet.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(tablet.getByTestId('reception-signed-in')).toBeVisible({ timeout: 30_000 });
        await expect(tablet.getByTestId('reception-open')).toHaveCount(0);
        await tablet.getByRole('button', { name: 'Выйти из аккаунта' }).click();
        await expect(door).toBeVisible({ timeout: 60_000 });
    });

    await test.step('ключ планшета не открывает ничего другого', async () => {
        const cookies = await tablet.context().cookies();
        const key = cookies.find(({ name }) => name === '__Secure-kezek-desk');
        expect(key).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/api/reception' });
        const cookie = `${key?.name}=${key?.value}`;
        for (const path of ['/api/dashboard/overview', '/api/dashboard/finance/all', '/api/dashboard/staff', '/api/dashboard/administrators', `/api/dashboard/reception/day?branch_id=${salon.branch}`, `/api/dashboard/reception?biz_id=${salon.biz}`, `/api/administrator/queue?branch_id=${salon.branch}`, `/api/bookings/${salon.past}/history`, '/api/queue/my']) {
            const status = (await tablet.request.get(path, { headers: { cookie, ...headers() } })).status();
            expect([401, 403, 404, 405], `${path}: ${status}`).toContain(status);
        }
        for (const path of ['/dashboard', '/dashboard/reception', '/staff', '/administrator', '/admin', '/cabinet/profile']) {
            const body = await (await tablet.request.get(path, { headers: { cookie } })).text();
            for (const secret of ['Тайный Гость', 'Планшет у входа']) expect(body, path).not.toContain(secret);
        }
        const rest = createClient(supabaseUrl(), readRequiredEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY'), { auth: { persistSession: false }, global: { headers: { cookie, 'x-desk-unlock': opened } } });
        for (const table of ['desk_devices', 'desk_unlocks', 'desk_people', 'desk_codes', 'desk_visits']) expect((await rest.from(table).select('*').limit(1)).error, table).toBeTruthy();
        expect((await rest.from('bookings').select('id').eq('id', salon.past)).data ?? []).toEqual([]);
        for (const [name, args] of [['desk_session', { p_key: key?.value ?? '' }], ['desk_code_state', { p_code_hash: scanned, p_user: salon.client.id }], ['desk_day', { p_biz: salon.biz, p_branch: salon.branch, p_day: null, p_actor: salon.owner.id }]] as const) {
            expect((await rest.rpc(name, args)).error, name).toBeTruthy();
        }
    });

    await test.step('чужой Origin получает отказ', async () => {
        for (const path of ['session', 'door', 'visit/join', 'visit/close', 'lock', 'pair']) {
            for (const foreign of ['https://evil.example', 'null']) {
                expect((await tablet.request.post(`/api/reception/${path}`, { headers: { origin: foreign }, data: {} })).status(), `${path} ${foreign}`).toBe(403);
            }
        }
    });

    await test.step('клиента отвлекли: экран спрашивает и закрывается сам, телефон открывает его снова', async () => {
        // The place of the client is closed, so they may join again.
        await scan(client, tablet);
        await goOn(client, tablet);
        const opening = Date.now();
        await expect(tablet.getByTestId('reception-still-here')).toBeVisible({ timeout: 90_000 });
        await shots(tablet, 'client-still-here');
        await expect(tablet.getByTestId('reception-closed')).toContainText('нажмите на телефоне «Продолжить на планшете»', { timeout: 30_000 });
        const after = Date.now() - opening;
        expect(after, `closed after ${after} ms`).toBeGreaterThanOrEqual(55_000);
        await expect(client.getByTestId('desk-phone-continue')).toBeEnabled({ timeout: 60_000 });
        await goOn(client, tablet);
        await tablet.getByTestId('reception-client-close').click();
        await expect(door).toBeVisible({ timeout: 30_000 });
    });

    await test.step('через 3 минуты без действий рабочий экран закрывается сам', async () => {
        opened = await openWork(master, tablet);
        const opening = Date.now();
        await expect(tablet.getByTestId('reception-closed')).toContainText('Рабочий экран закрыт', { timeout: 240_000 });
        const after = Date.now() - opening;
        expect(after, `closed after ${after} ms`).toBeGreaterThanOrEqual(165_000);
        await expect.poll(old).toBe(423);
    });

    await test.step('снятие человека закрывает его открытый экран', async () => {
        opened = await openWork(master, tablet);
        expect(await old()).toBe(200);
        await open(owner, '/dashboard/reception');
        const branch = owner.getByTestId('reception-branch');
        await branch.getByRole('button', { name: 'Убрать', exact: true }).click();
        await owner.getByRole('dialog').getByRole('button', { name: 'Убрать', exact: true }).click();
        await expect(branch).toContainText('Пока никого', { timeout: 30_000 });
        const refused = await tablet.request.post(`/api/reception/bookings/${salon.past}/attendance`, { headers: headers(), data: { attended: false } });
        expect(refused.status()).toBe(423);
        await expect(door).toBeVisible({ timeout: 60_000 });
        // The same person is a client like anybody else now.
        await scan(master, tablet);
        await expect(master.getByTestId('desk-phone')).not.toHaveAttribute('data-screen', /work|loading/, { timeout: 30_000 });
    });

    await test.step('отключённый планшет говорит об этом и больше ничего не показывает', async () => {
        await owner.getByTestId('reception-device').getByRole('button', { name: 'Отключить' }).click();
        await owner.getByRole('dialog').getByRole('button', { name: 'Отключить' }).click();
        await expect(owner.getByTestId('reception-owner')).toContainText('Планшетов пока нет', { timeout: 30_000 });
        await expect(tablet.getByText('Владелец отключил этот планшет')).toBeVisible({ timeout: 60_000 });
        await expect(tablet.getByTestId('reception-qr')).toHaveCount(0);
        await expect(tablet.getByTestId('reception-master')).toHaveCount(0);
        expect((await tablet.request.get(`/api/reception/day?day=${businessDate(0)}`)).status()).toBe(401);
    });
});
