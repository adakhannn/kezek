/**
 * E2E: общий ноутбук «Ресепшен» (docs/RECEPTION_DESK.md).
 * - администратор платформы включает раздел, до этого владелец его не видит;
 * - владелец подключает ноутбук по коду и отмечает мастера, мастер ставит свой PIN в профиле;
 * - закрытый экран не называет клиентов, услуги и номера; после PIN человек отмечает приход, записывает и отменяет, история пишет «у стойки»;
 * - ключ ноутбука не открывает ничего, кроме /api/reception, чужой Origin получает отказ;
 * - снятие человека и отключение ноутбука останавливают следующую же команду;
 * - без связи (запросы висят) экран сам говорит «Нет связи», PIN-окно — что PIN мог не дойти; ответ на запись потерян — повторное «Записать»
 *   не делает второй записи; связь вернулась — предупреждение уходит само; через 3 минуты без действий экран закрывается сам.
 *
 * Нужны локальный стек и DESK_PIN_SECRET (одноразовое значение) у сервера и у запуска; без него раздела нет, и спека пропускается.
 * E2E_SHOTS_DIR=<dir>: экраны ноутбука, планшета и 375 px.
 */
import { createClient } from '@supabase/supabase-js';

import { createSessionCookies } from './authHelpers';
import { expect, test, waitForHydration, type Browser, type Page } from './fixtures';
import { businessDate } from './flows';
import { getBaseUrl, readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('reception.spec.ts', ['E2E_TEST_PASSWORD', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'E2E_TEST_SUPER_ADMIN_EMAIL']);
// eslint-disable-next-line playwright/no-skipped-test
async function confirmMove(page: Page) {
    await page.getByTestId('move-sheet').getByLabel('Клиент знает о переносе и согласен').check();
    await page.getByTestId('move-confirm').click();
    await expect(page.getByTestId('move-sheet')).toBeHidden({ timeout: 20_000 });
}

test.skip(!process.env.DESK_PIN_SECRET, 'reception.spec.ts needs DESK_PIN_SECRET (a throwaway value, local stack only)');

// Over 3 minutes of it are the auto-lock waiting for real, and about one more the connection that hangs.
test.describe.configure({ mode: 'serial', timeout: 900_000 });

const PHONE = '+996700000512';
const PIN = '7294';
const SIZES = [['laptop', 1366, 768], ['tablet', 820, 1180], ['phone', 375, 812]] as const;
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
    const account = async (person: string, name: string) => {
        const email = `e2e-reception-${person}-${tag}@kezek.test`;
        const { data, error } = await admin.auth.admin.createUser({ email, password: readRequiredEnv('E2E_TEST_PASSWORD'), email_confirm: true, user_metadata: { full_name: name } });
        if (error || !data.user) throw new Error(`E2E account: ${error?.message}`);
        const profile = await admin.from('profiles').upsert({ id: data.user.id, full_name: name });
        if (profile.error) throw new Error(`E2E profile: ${profile.error.message}`);
        return { id: data.user.id, email, name };
    };
    const owner = await account('owner', 'E2E Хозяйка');
    const master = await account('master', 'E2E Айгуль');
    const biz = await insert('businesses', { name: 'E2E Салон с ресепшеном', slug: `e2e-reception-${tag}`, tz: 'Asia/Bishkek', is_approved: true, owner_id: owner.id, branch_limit: 1, walk_in_queue_mode: 'staff', walk_in_requires_shift: false });
    await insert('user_roles', { user_id: owner.id, biz_id: biz, role_id: await role('owner') });
    await insert('user_roles', { user_id: master.id, biz_id: biz, role_id: await role('staff') });
    const intervals = [{ start: '00:00', end: '23:59' }];
    const branch = await insert('branches', { biz_id: biz, name: 'E2E Зал', address: 'Бишкек, ул. Тестовая, 5', is_active: true });
    const service = await insert('services', { biz_id: biz, branch_id: branch, name_ru: 'Секретная услуга', duration_min: 30, price_from: 777, price_to: 777, active: true });
    for (let day = 0; day < 7; day++) await insert('branch_working_hours', { biz_id: biz, branch_id: branch, day_of_week: day, intervals, breaks: [] });
    const masterOf = async (name: string, userId: string | null) => {
        const id = await insert('staff', { biz_id: biz, branch_id: branch, user_id: userId, full_name: name, is_active: true, percent_master: 60, percent_salon: 40 });
        await insert('staff_branch_assignments', { biz_id: biz, staff_id: id, branch_id: branch, valid_from: '2026-01-01' });
        await insert('service_staff', { service_id: service, staff_id: id, is_active: true });
        for (let day = 0; day < 7; day++) await insert('working_hours', { biz_id: biz, staff_id: id, day_of_week: day, intervals, breaks: [] });
        return id;
    };
    const staff = await masterOf(master.name, master.id);
    const other = await masterOf('E2E Нурлан', null);
    const start = Math.floor(Date.now() / 3_600_000 - 25) * 3_600_000;
    const visit = (staffId: string, client: string, later = 0) => insert('bookings', {
        biz_id: biz, branch_id: branch, service_id: service, staff_id: staffId, client_name: client, client_phone: PHONE, status: 'confirmed', source: 'dashboard',
        start_at: new Date(start + later).toISOString(), end_at: new Date(start + later + 30 * 60_000).toISOString(),
    });
    const past = await visit(other, 'E2E Тайный Гость');
    // Within the same hour, so on the same day.
    const absent = await visit(other, 'E2E Пропавший Гость', 30 * 60_000);
    await visit(staff, 'E2E Своя Гостья');
    return { admin, biz, branch, owner, master, past, absent, pastDay: new Date(start).toLocaleDateString('en-CA', { timeZone: 'Asia/Bishkek' }) };
}

async function signedIn(browser: Browser, email: string) {
    const context = await browser.newContext({ baseURL: getBaseUrl() });
    await context.addCookies(await createSessionCookies(email));
    return context.newPage();
}

async function open(page: Page, path: string) {
    await page.goto(path);
    await waitForHydration(page);
}

async function shots(page: Page, name: string) {
    const dir = process.env.E2E_SHOTS_DIR;
    const before = page.viewportSize();
    for (const [size, width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        if (dir) await page.screenshot({ path: `${dir}/${name}-${size}.png`, fullPage: true });
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(wide, `${name} ${size}: шире экрана`).toBeLessThanOrEqual(0);
    }
    if (before) await page.setViewportSize(before);
}

/** Opens the desk with the keyboard of the page and returns the number of the open screen, which only the server's answer holds. */
async function unlock(page: Page, action: string): Promise<string> {
    await page.getByRole('button', { name: action, exact: true }).click();
    await page.getByTestId('reception-people').getByRole('button', { name: /E2E Айгуль/ }).click();
    const answer = page.waitForResponse((response) => response.url().endsWith('/api/reception/unlock'));
    await page.keyboard.type(PIN);
    const body = await (await answer).json() as { data?: { unlock?: string } };
    await expect(page.getByTestId('reception-open')).toBeVisible({ timeout: 30_000 });
    return body.data?.unlock ?? '';
}

test('ресепшен: подключение, PIN, работа у стойки, закрытый экран, отключение', async ({ browser }) => {
    const salon = await createSalon();
    const owner = await signedIn(browser, salon.owner.email);
    const master = await signedIn(browser, salon.master.email);
    // The shared laptop: no account in this browser, at any moment.
    const laptop = await (await browser.newContext({ baseURL: getBaseUrl(), viewport: { width: 1366, height: 768 } })).newPage();
    for (const page of [owner, master, laptop]) page.setDefaultTimeout(60_000);
    const origin = new URL(getBaseUrl()).origin;

    await test.step('раздел включает администратор платформы', async () => {
        await open(owner, '/dashboard/staff');
        await expect(owner.getByTestId('administrators')).toBeVisible({ timeout: 60_000 });
        await expect(owner.getByTestId('reception-owner')).toHaveCount(0);
        const platform = await signedIn(browser, readRequiredEnv('E2E_TEST_SUPER_ADMIN_EMAIL'));
        await open(platform, `/admin/businesses/${salon.biz}`);
        const card = platform.getByTestId('admin-business-reception');
        await card.getByRole('button').click({ timeout: 60_000 });
        await expect(card).toContainText('Включён', { timeout: 30_000 });
    });

    await test.step('владелец подключает ноутбук по коду', async () => {
        await open(laptop, '/reception');
        await laptop.getByRole('button', { name: 'Показать код' }).click({ timeout: 60_000 });
        const shown = laptop.getByTestId('reception-code');
        await expect(shown).toBeVisible({ timeout: 30_000 });
        const code = (await shown.innerText()).trim();
        await shots(laptop, 'connect');

        await open(owner, '/dashboard/staff');
        const section = owner.getByTestId('reception-owner');
        await section.getByRole('button', { name: 'Подключить компьютер' }).click({ timeout: 60_000 });
        const form = section.getByTestId('reception-connect-form');
        await form.getByLabel('Код с экрана компьютера').fill(code);
        await form.getByLabel('Название компьютера').fill('Ноутбук у входа');
        await form.getByRole('button', { name: 'Проверить код' }).click();
        await expect(form).toContainText('Подключить его к филиалу «E2E Зал»?', { timeout: 30_000 });
        await form.getByRole('button', { name: 'Подключить', exact: true }).click();
        await expect(section.getByTestId('reception-device')).toContainText('Ноутбук у входа', { timeout: 30_000 });
        await expect(laptop.getByTestId('reception-locked')).toBeVisible({ timeout: 60_000 });
        await expect(laptop.getByText('За этим компьютером пока никто не отмечен')).toBeVisible();
    });

    await test.step('владелец отмечает мастера, мастер ставит PIN в своём профиле', async () => {
        const branch = owner.getByTestId('reception-branch');
        await branch.getByLabel('Добавить человека').selectOption({ label: 'E2E Айгуль' });
        await branch.getByRole('button', { name: 'Добавить', exact: true }).click();
        await expect(branch).toContainText('PIN ещё не создан', { timeout: 30_000 });

        await open(master, '/cabinet/profile');
        const pin = master.getByTestId('desk-pin');
        const set = async (value: string) => {
            await pin.getByLabel('Новый PIN').fill(value);
            await pin.getByLabel('Ещё раз').fill(value);
            await pin.getByRole('button', { name: /Создать PIN|Сменить PIN/ }).click();
        };
        await set('1234');
        await expect(pin).toContainText('Такой PIN легко угадать', { timeout: 30_000 });
        await set(PIN);
        await expect(pin).toContainText('PIN сохранён', { timeout: 30_000 });
        await shots(master, 'own-pin');
        await open(owner, '/dashboard/staff');
        await expect(owner.getByTestId('reception-branch')).toContainText('PIN создан', { timeout: 60_000 });
        await shots(owner, 'owner');
    });

    await test.step('закрытый экран показывает занятость без клиентов', async () => {
        await open(laptop, '/reception');
        await expect(laptop.getByTestId('reception-master').filter({ hasText: 'E2E Айгуль' })).toBeVisible({ timeout: 60_000 });
        const day = await laptop.request.get(`/api/reception/day?day=${salon.pastDay}`);
        expect(day.status()).toBe(200);
        const text = await day.text();
        expect(text).toContain('busy');
        for (const secret of ['Тайный', 'Секретная', PHONE.slice(1), salon.past]) expect(text, secret).not.toContain(secret);
        await expect(laptop.locator('body')).not.toContainText('Тайный');
        await shots(laptop, 'locked');
    });

    let opened = '';
    await test.step('неверный PIN, затем верный', async () => {
        await laptop.getByRole('button', { name: 'Открыть записи' }).click();
        await laptop.getByTestId('reception-people').getByRole('button', { name: /E2E Айгуль/ }).click();
        await laptop.keyboard.type('8350');
        await expect(laptop.getByText('Неверный PIN. Осталось попыток: 4')).toBeVisible({ timeout: 30_000 });
        await shots(laptop, 'pin');
        await laptop.keyboard.press('Escape');
        opened = await unlock(laptop, 'Открыть записи');
        expect(opened).not.toBe('');
        await expect(laptop.getByTestId('reception-open')).toContainText('Работает: E2E Айгуль');
        await expect(laptop.getByTestId('reception-missed')).toContainText('Неверных PIN с прошлого входа: 1');
        // The number of the open screen is in the memory of the page only.
        expect(await laptop.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]))).not.toContain(opened);
    });

    await test.step('отмечает приход и открывает один номер', async () => {
        await laptop.getByRole('button', { name: 'Предыдущий день' }).click();
        if (salon.pastDay !== businessDate(-1)) await laptop.getByRole('button', { name: 'Предыдущий день' }).click();
        await laptop.getByTestId('reception-booking').filter({ hasText: 'E2E Тайный Гость' }).click({ timeout: 30_000 });
        const card = laptop.getByTestId('reception-booking-card');
        await expect(card).toContainText('Секретная услуга', { timeout: 30_000 });
        await expect(card).not.toContainText(PHONE);
        await expect(card).not.toContainText('777');
        await card.getByRole('button', { name: 'Показать номер' }).click();
        await expect(card.getByTestId('reception-phone')).toContainText(PHONE, { timeout: 30_000 });
        await card.getByRole('button', { name: 'Пришёл', exact: true }).click();
        await expect(card).toContainText('у стойки', { timeout: 30_000 });
        await expect(card).toContainText('E2E Айгуль');
        await shots(laptop, 'booking');
        const { data } = await salon.admin.from('bookings').select('status').eq('id', salon.past).single();
        expect(data?.status).toBe('paid');
        // The history of the booking says where and who.
        const events = await salon.admin.from('booking_events').select('via, actor_id').eq('booking_id', salon.past).eq('via', 'desk');
        expect(events.data, JSON.stringify(events.error)).toContainEqual({ via: 'desk', actor_id: salon.master.id });
        await card.getByRole('button', { name: 'К записям дня' }).click();
        await laptop.getByTestId('reception-booking').filter({ hasText: 'E2E Пропавший Гость' }).click({ timeout: 30_000 });
        await card.getByRole('button', { name: 'Не пришёл', exact: true }).click({ timeout: 30_000 });
        await expect(card).toContainText('у стойки', { timeout: 30_000 });
        await expect.poll(async () => (await salon.admin.from('bookings').select('status').eq('id', salon.absent).single()).data?.status, { timeout: 30_000 }).toBe('no_show');
        // The sum of their own visit is written in the shift.
        await card.getByRole('button', { name: 'К записям дня' }).click();
        await laptop.getByTestId('reception-booking').filter({ hasText: 'E2E Своя Гостья' }).click({ timeout: 30_000 });
        await expect(card).toContainText('Это ваш визит', { timeout: 30_000 });
        await expect(card.getByRole('button', { name: 'Пришёл', exact: true })).toHaveCount(0);
    });

    let created = '';
    await test.step('записывает и отменяет с причиной', async () => {
        await laptop.getByRole('navigation', { name: 'Ресепшен' }).getByRole('button', { name: 'Новая запись' }).click();
        const form = laptop.getByTestId('reception-new');
        await form.getByRole('button', { name: 'Завтра', exact: true }).click({ timeout: 30_000 });
        await form.getByLabel('Мастер', { exact: true }).selectOption({ label: 'E2E Айгуль' });
        await form.getByLabel('Услуга', { exact: true }).selectOption({ index: 1 });
        await form.getByLabel('Время', { exact: true }).selectOption({ label: '10:00–10:30' }, { timeout: 30_000 });
        await form.getByLabel('Имя клиента').fill('E2E Новая Гостья');
        await shots(laptop, 'new');
        // The server books, its answer is lost on the way: the page may not call it failed, and the same press must not book twice.
        const bookings = '**/api/reception/bookings';
        let reached = 0;
        await laptop.route(bookings, async (route) => {
            if (route.request().method() !== 'POST') return route.fallback();
            reached += 1;
            await route.fetch();
        });
        await form.getByRole('button', { name: 'Записать' }).last().click();
        await expect(form.getByText(/Ответ не пришёл. Ничего не меняйте и нажмите «Записать» ещё раз/)).toBeVisible({ timeout: 30_000 });
        expect(reached).toBe(1);
        await laptop.unroute(bookings);
        const answer = laptop.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/api/reception/bookings'));
        await form.getByRole('button', { name: 'Записать' }).last().click();
        const body = await (await answer).json() as { ok: boolean; data: { booking_id: string } };
        expect(body, JSON.stringify(body)).toMatchObject({ ok: true });
        created = body.data.booking_id;
        const same = await salon.admin.from('bookings').select('id').eq('biz_id', salon.biz).eq('client_name', 'E2E Новая Гостья');
        expect(same.data).toEqual([{ id: created }]);
        const card = laptop.getByTestId('reception-booking-card');
        await expect(card).toContainText('E2E Новая Гостья', { timeout: 30_000 });
        await card.getByRole('button', { name: 'Перенести или сменить мастера' }).click();
        const sheet = laptop.getByTestId('move-sheet');
        await sheet.getByTestId('slot-grid').getByRole('radio').last().click({ timeout: 30_000 });
        await sheet.getByRole('radio', { name: 'Салон не работает в это время' }).check();
        await shots(laptop, 'move');
        const moved = laptop.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith(`/api/reception/bookings/${created}/move`));
        await confirmMove(laptop);
        expect((await moved).status()).toBe(200);
        await expect(card).toContainText('Салон не работает в это время', { timeout: 30_000 });
        await card.getByRole('button', { name: 'Отменить запись' }).click();
        const dialog = laptop.getByRole('dialog');
        await dialog.getByRole('radio').first().check();
        await dialog.getByRole('button', { name: 'Отменить запись' }).click();
        await expect(card).toContainText('Отменено', { timeout: 30_000 });
        const { data } = await salon.admin.from('booking_events').select('via, actor_id, desk_device_id').eq('booking_id', created).eq('kind', 'cancelled').single();
        expect(data).toMatchObject({ via: 'desk', actor_id: salon.master.id });
        expect(data?.desk_device_id).toBeTruthy();
    });

    await test.step('живая очередь: добавляет и зовёт', async () => {
        await laptop.getByRole('navigation', { name: 'Ресепшен' }).getByRole('button', { name: 'Очередь' }).click();
        const open = laptop.getByTestId('reception-open');
        await open.getByRole('button', { name: 'Добавить в очередь' }).click({ timeout: 30_000 });
        await open.getByRole('checkbox').first().check();
        await open.getByRole('radio', { name: 'Имя и телефон' }).check();
        await open.getByLabel('Имя', { exact: true }).fill('E2E Гость Очереди');
        await open.getByRole('button', { name: 'Встать в очередь' }).click();
        await expect(open.getByText(/E2E Гость Очереди в очереди к мастеру/)).toBeVisible({ timeout: 30_000 });
        await shots(laptop, 'queue');
        await open.getByRole('button', { name: 'Позвать следующего' }).and(open.locator(':enabled')).first().click();
        await expect(open.getByText('Позвали', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
        const { data } = await salon.admin.from('walk_in_queue_entries').select('status').eq('biz_id', salon.biz).single();
        expect(data).toMatchObject({ status: 'called' });
    });

    const headers = () => ({ origin, 'x-desk-unlock': opened });
    await test.step('F9 закрывает экран, прежний номер больше не работает', async () => {
        await laptop.keyboard.press('F9');
        await expect(laptop.getByTestId('reception-locked')).toBeVisible();
        await expect(laptop.locator('body')).not.toContainText('E2E Новая Гостья');
        await expect.poll(async () => (await laptop.request.get(`/api/reception/bookings?day=${salon.pastDay}`, { headers: headers() })).status()).toBe(423);
    });

    await test.step('нет связи: экран говорит сам, PIN-окно — что PIN мог не дойти; связь вернулась — всё само', async () => {
        const all = '**/api/reception/**';
        // Asked and never answered, like the laptop that fell asleep or a network that hangs.
        await laptop.route(all, () => undefined);
        const locked = laptop.getByTestId('reception-locked');
        await expect(locked.getByTestId('reception-connection')).toContainText(/Нет связи, данные на \d\d:\d\d|Связи пока нет, данные на \d\d:\d\d/, { timeout: 60_000 });
        await shots(laptop, 'no-connection');
        await laptop.getByRole('button', { name: 'Открыть записи' }).click();
        await laptop.getByTestId('reception-people').getByRole('button', { name: /E2E Айгуль/ }).click();
        await laptop.keyboard.type(PIN);
        await expect(laptop.getByText('Проверяем PIN…')).toBeVisible();
        await expect(laptop.getByText(/Ответ не пришёл: PIN мог не дойти до сервера/)).toBeVisible({ timeout: 30_000 });
        await shots(laptop, 'pin-unknown');
        await laptop.keyboard.press('Escape');
        await laptop.unroute(all);
        await laptop.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect(locked.getByTestId('reception-connection')).toHaveCount(0, { timeout: 30_000 });
        await expect(locked.getByTestId('reception-session-failed')).toHaveCount(0);
    });

    await test.step('по-киргизски и по-английски', async () => {
        for (const [locale, name, action] of [['ky', 'Кыргызча', 'Жазылууларды ачуу'], ['en', 'English', 'Open the bookings'], ['ru', 'Русский', '']] as const) {
            await laptop.getByTestId('language-trigger').click();
            await laptop.getByRole('menuitemradio', { name }).click();
            if (!action) break;
            await shots(laptop, `locked-${locale}`);
            await laptop.getByRole('button', { name: action, exact: true }).click();
            await laptop.getByTestId('reception-people').getByRole('button', { name: /E2E Айгуль/ }).click();
            await shots(laptop, `pin-${locale}`);
            await laptop.keyboard.press('Escape');
            await unlock(laptop, action);
            await shots(laptop, `open-${locale}`);
            await laptop.keyboard.press('F9');
            await expect(laptop.getByTestId('reception-locked')).toBeVisible();
        }
        await expect(laptop.getByRole('button', { name: 'Открыть записи' })).toBeVisible({ timeout: 30_000 });
    });

    await test.step('личный аккаунт, открытый в этом браузере позже, закрывает ресепшен', async () => {
        await unlock(laptop, 'Открыть записи');
        await laptop.context().addCookies(await createSessionCookies(salon.master.email));
        await laptop.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(laptop.getByTestId('reception-signed-in')).toBeVisible({ timeout: 30_000 });
        await expect(laptop.getByTestId('reception-open')).toHaveCount(0);
        await laptop.getByRole('button', { name: 'Выйти' }).first().click();
        await expect(laptop.getByTestId('reception-locked')).toBeVisible({ timeout: 60_000 });
    });

    await test.step('ключ ноутбука не открывает ничего другого', async () => {
        const cookies = await laptop.context().cookies();
        const key = cookies.find(({ name }) => name === '__Secure-kezek-desk');
        expect(key).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/api/reception' });
        const cookie = `${key?.name}=${key?.value}`;
        for (const path of ['/api/dashboard/overview', '/api/dashboard/finance/all', '/api/dashboard/staff', '/api/dashboard/administrators', `/api/administrator/queue?branch_id=${salon.branch}`, `/api/bookings/${salon.past}/history`, '/api/me/desk-pin']) {
            const status = (await laptop.request.get(path, { headers: { cookie, ...headers() } })).status();
            expect([401, 403, 404, 405], `${path}: ${status}`).toContain(status);
        }
        for (const path of ['/dashboard', '/staff', '/administrator', '/admin', '/cabinet/profile']) {
            const body = await (await laptop.request.get(path, { headers: { cookie } })).text();
            for (const secret of ['Тайный Гость', 'Ноутбук у входа']) expect(body, path).not.toContain(secret);
        }
        const rest = createClient(supabaseUrl(), readRequiredEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY'), { auth: { persistSession: false }, global: { headers: { cookie, 'x-desk-unlock': opened } } });
        for (const table of ['desk_devices', 'desk_unlocks', 'desk_pins', 'desk_people']) expect((await rest.from(table).select('*').limit(1)).error, table).toBeTruthy();
        expect((await rest.from('bookings').select('id').eq('id', salon.past)).data ?? []).toEqual([]);
        expect((await rest.rpc('desk_session', { p_key: key?.value ?? '' })).error).toBeTruthy();
    });

    await test.step('чужой Origin получает отказ', async () => {
        for (const path of ['session', 'unlock', 'lock', 'pair']) {
            for (const foreign of ['https://evil.example', 'null']) {
                expect((await laptop.request.post(`/api/reception/${path}`, { headers: { origin: foreign }, data: {} })).status(), `${path} ${foreign}`).toBe(403);
            }
        }
    });

    await test.step('через 3 минуты без действий экран закрывается сам', async () => {
        const opening = Date.now();
        opened = await unlock(laptop, 'Открыть записи');
        await expect(laptop.getByTestId('reception-locked')).toBeVisible({ timeout: 240_000 });
        const after = Date.now() - opening;
        expect(after, `closed after ${after} ms`).toBeGreaterThanOrEqual(170_000);
        await expect.poll(async () => (await laptop.request.get(`/api/reception/bookings?day=${salon.pastDay}`, { headers: headers() })).status()).toBe(423);
    });

    await test.step('снятие человека закрывает его открытый экран', async () => {
        opened = await unlock(laptop, 'Открыть записи');
        expect((await laptop.request.get(`/api/reception/bookings?day=${salon.pastDay}`, { headers: headers() })).status()).toBe(200);
        const branch = owner.getByTestId('reception-branch');
        await branch.getByRole('button', { name: 'Убрать', exact: true }).click();
        await owner.getByRole('dialog').getByRole('button', { name: 'Убрать', exact: true }).click();
        await expect(branch).toContainText('Пока никого', { timeout: 30_000 });
        const refused = await laptop.request.post(`/api/reception/bookings/${salon.past}/attendance`, { headers: headers(), data: { attended: false } });
        expect(refused.status()).toBe(423);
        await expect(laptop.getByTestId('reception-locked')).toBeVisible({ timeout: 60_000 });
    });

    await test.step('отключённый ноутбук говорит об этом и больше ничего не показывает', async () => {
        await owner.getByTestId('reception-device').getByRole('button', { name: 'Отключить' }).click();
        await owner.getByRole('dialog').getByRole('button', { name: 'Отключить' }).click();
        await expect(owner.getByTestId('reception-owner')).toContainText('Компьютеров пока нет', { timeout: 30_000 });
        await expect(laptop.getByText('Владелец отключил этот компьютер')).toBeVisible({ timeout: 60_000 });
        await expect(laptop.getByTestId('reception-master')).toHaveCount(0);
        expect((await laptop.request.get(`/api/reception/day?day=${businessDate(0)}`)).status()).toBe(401);
    });
});
