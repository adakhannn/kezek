/**
 * E2E: администратор салона (docs/ADMINISTRATOR.md).
 * - владелец создаёт ссылку на один филиал, человек принимает её и открывает свой кабинет;
 * - администратор записывает, подтверждает, переносит, отменяет с причиной, отмечает «Пришёл» и открывает один номер;
 * - добавляет клиента в базу салона, но саму базу не видит;
 * - чужой филиал, деньги, отчёты, клиенты, выгрузка и настройки закрыты: страницы, API и прямое чтение через REST;
 * - владелец снимает администратора, и следующий же запрос получает отказ.
 *
 * Свой салон и свои аккаунты на каждый запуск: администратор здесь не мастер, не владелец и не клиент салона.
 * SUPPLIES_ENABLED=true и DAY_OFF_PICKS_ENABLED=true (сервер и запуск): расходники и выходные тоже проверяются, иначе они
 * выключены до всякой проверки прав.
 * E2E_SHOTS_DIR=<dir>: экраны 375 px на русском и кыргызском, в светлой и тёмной теме.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { createSessionCookies } from './authHelpers';
import { expect, test, waitForHydration, type Browser, type Page } from './fixtures';
import { businessDate, pickStripDay, publishedWeek } from './flows';
import { getBaseUrl, readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('administrator.spec.ts', ['E2E_TEST_PASSWORD', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']);

test.describe.configure({ mode: 'serial', timeout: 420_000 });

const PHONE = '+996700000411';
const supabaseUrl = () => process.env.E2E_SUPABASE_AUTH_URL || readRequiredEnv('NEXT_PUBLIC_SUPABASE_URL');

async function createSalon() {
    const admin = createClient(supabaseUrl(), readRequiredEnv('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
    const tag = Date.now();
    const insert = async (table: string, row: Record<string, unknown>): Promise<string> => {
        const { data, error } = await admin.from(table).insert(row).select('*').single();
        if (error) throw new Error(`E2E ${table}: ${error.message}`);
        return String((data as { id?: string }).id ?? '');
    };
    const account = async (person: string, name: string) => {
        const email = `e2e-desk-${person}-${tag}@kezek.test`;
        const { data, error } = await admin.auth.admin.createUser({ email, password: readRequiredEnv('E2E_TEST_PASSWORD'), email_confirm: true, user_metadata: { full_name: name } });
        if (error || !data.user) throw new Error(`E2E account: ${error?.message}`);
        const profile = await admin.from('profiles').upsert({ id: data.user.id, full_name: name });
        if (profile.error) throw new Error(`E2E profile: ${profile.error.message}`);
        return { id: data.user.id, email, name };
    };
    const owner = await account('owner', 'E2E Хозяйка');
    const desk = await account('desk', 'E2E Админ');
    const biz = await insert('businesses', { name: 'E2E Салон с администратором', slug: `e2e-desk-${tag}`, tz: 'Asia/Bishkek', is_approved: true, owner_id: owner.id, branch_limit: 2 });
    const { data: role, error } = await admin.from('roles').select('id').eq('key', 'owner').single();
    if (error) throw new Error(`E2E roles: ${error.message}`);
    await insert('user_roles', { user_id: owner.id, biz_id: biz, role_id: role.id });
    const intervals = [{ start: '00:00', end: '23:59' }];
    const branchOf = async (name: string) => {
        const branch = await insert('branches', { biz_id: biz, name, address: 'Бишкек, ул. Тестовая, 4', is_active: true });
        const service = await insert('services', { biz_id: biz, branch_id: branch, name_ru: 'Стрижка', duration_min: 30, price_from: 777, price_to: 777, active: true });
        for (let day = 0; day < 7; day++) await insert('branch_working_hours', { biz_id: biz, branch_id: branch, day_of_week: day, intervals, breaks: [] });
        return { branch, service };
    };
    const masterOf = async ({ branch, service }: { branch: string; service: string }, name: string) => {
        const staff = await insert('staff', { biz_id: biz, branch_id: branch, full_name: name, is_active: true, percent_master: 60, percent_salon: 40 });
        await insert('staff_branch_assignments', { biz_id: biz, staff_id: staff, branch_id: branch, valid_from: '2026-01-01' });
        await insert('service_staff', { service_id: service, staff_id: staff, is_active: true });
        await insert('staff_schedule_versions', publishedWeek({ biz_id: biz, branch_id: branch, staff_id: staff }, intervals));
        return staff;
    };
    const centre = await branchOf('E2E Центр');
    const other = await branchOf('E2E Восток');
    const first = await masterOf(centre, 'E2E Первый');
    await masterOf(centre, 'E2E Вторая');
    const there = await masterOf(other, 'E2E Дальний');
    const booking = (at: { branch: string; service: string }, staff: string, hours: number, status: string, client: string) => {
        const start = Math.floor(Date.now() / 3_600_000 + hours) * 3_600_000;
        return insert('bookings', {
            biz_id: biz, branch_id: at.branch, service_id: at.service, staff_id: staff, client_name: client, client_phone: PHONE, status, source: 'dashboard',
            start_at: new Date(start).toISOString(), end_at: new Date(start + 30 * 60_000).toISOString(),
            ...(status === 'hold' ? { expires_at: new Date(Date.now() + 3_600_000).toISOString() } : {}),
        });
    };
    return {
        admin, biz, owner, desk, centre: centre.branch, other: other.branch, master: first,
        past: await booking(centre, first, -26, 'confirmed', 'E2E Вчерашний'),
        hold: await booking(centre, first, 50, 'hold', 'E2E Ждущий'),
        foreign: await booking(other, there, 52, 'confirmed', 'E2E Чужой'),
    };
}

async function contextOf(browser: Browser, email: string, phone = false) {
    const context = await browser.newContext({ baseURL: getBaseUrl(), ...(phone ? { viewport: { width: 375, height: 812 } } : {}) });
    const cookies = await createSessionCookies(email);
    await context.addCookies(cookies);
    return { context, cookies };
}

async function open(page: Page, path: string) {
    const response = await page.goto(path);
    await waitForHydration(page);
    return response;
}

/** `opens`: what appears after a press on `ready`, for a window behind a button. */
async function shots(browser: Browser, admin: SupabaseClient, user: { id: string; email: string }, pages: [name: string, path: string, ready: string, opens?: string][]) {
    const dir = process.env.E2E_SHOTS_DIR;
    if (!dir) return;
    for (const locale of ['ky', 'ru']) {
        // The language an account has saved wins over a new browser.
        const saved = await admin.from('profiles').update({ preferred_locale: locale }).eq('id', user.id);
        if (saved.error) throw new Error(`E2E locale: ${saved.error.message}`);
        for (const theme of ['light', 'dark'] as const) {
            const { context } = await contextOf(browser, user.email, true);
            await context.addCookies([{ name: 'kezek_lang', value: locale, url: getBaseUrl() }]);
            const page = await context.newPage();
            await page.emulateMedia({ colorScheme: theme });
            for (const [name, path, ready, opens] of pages) {
                await open(page, path);
                await expect(page.getByTestId(ready).first()).toBeVisible({ timeout: 60_000 });
                if (opens) {
                    await page.getByTestId(ready).click();
                    await expect(page.getByTestId(opens)).toBeVisible({ timeout: 30_000 });
                }
                await expect(page.locator('html')).toHaveAttribute('lang', locale);
                await page.screenshot({ path: `${dir}/${name}-${locale}-${theme}.png`, fullPage: true, animations: 'disabled' });
                const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
                expect(wide, `${name} ${locale} ${theme}: шире экрана`).toBeLessThanOrEqual(0);
            }
            await context.close();
        }
    }
}

test('администратор: приглашение, работа с записями, закрытые деньги, снятие', async ({ browser }) => {
    const salon = await createSalon();
    const { context: ownerContext } = await contextOf(browser, salon.owner.email);
    const { context: deskContext } = await contextOf(browser, salon.desk.email);
    const owner = await ownerContext.newPage();
    const desk = await deskContext.newPage();
    const status = async (id: string) => {
        const { data, error } = await salon.admin.from('bookings').select('status, staff_id, start_at').eq('id', id).single();
        if (error) throw new Error(`E2E booking: ${error.message}`);
        return data as { status: string; staff_id: string; start_at: string };
    };
    let link = '';

    await test.step('до приглашения кабинета нет', async () => {
        await open(desk, '/administrator');
        await expect(desk.getByRole('heading', { name: 'У вас нет доступа администратора' })).toBeVisible({ timeout: 60_000 });
        expect((await desk.request.post(`/api/administrator/bookings/${salon.past}/phone`, { data: {} })).status()).toBe(403);
    });

    await test.step('владелец создаёт ссылку на один филиал', async () => {
        await open(owner, '/dashboard/staff');
        const section = owner.getByTestId('administrators');
        await section.getByRole('button', { name: 'Пригласить администратора' }).click({ timeout: 60_000 });
        const form = section.getByTestId('administrator-invite-form');
        await form.getByRole('radio', { name: 'Только выбранные филиалы' }).check();
        await form.getByRole('checkbox', { name: 'E2E Центр' }).check();
        await form.getByRole('button', { name: 'Создать ссылку' }).click();
        const field = section.getByLabel('Ссылка-приглашение');
        await expect(field).toBeVisible({ timeout: 30_000 });
        link = await field.inputValue();
        expect(new URL(link).hash.length).toBeGreaterThan(40);
    });

    await test.step('человек принимает приглашение и видит свой филиал', async () => {
        // Only the path and the token: the link is made for the public address of the site.
        await open(desk, `/administrator/invite${new URL(link).hash}`);
        const card = desk.getByTestId('administrator-invite');
        await expect(card).toContainText('«E2E Салон с администратором» приглашает вас администратором.', { timeout: 60_000 });
        await expect(card).toContainText('Филиалы: E2E Центр');
        expect(new URL(desk.url()).hash).toBe('');
        await card.getByRole('button', { name: 'Принять приглашение' }).click();
        await card.getByRole('link', { name: 'Открыть кабинет' }).click({ timeout: 30_000 });
        await expect(desk.getByRole('heading', { name: 'Кабинет администратора' })).toBeVisible({ timeout: 60_000 });
        await expect(desk.getByText('E2E Салон с администратором · E2E Центр')).toBeVisible();
        await expect(desk.getByLabel('Филиал', { exact: true })).toHaveCount(0);
    });

    let created = '';
    await test.step('записывает клиента', async () => {
        await open(desk, '/administrator/new');
        await desk.getByRole('button', { name: 'Завтра', exact: true }).click({ timeout: 60_000 });
        await desk.getByLabel('Мастер', { exact: true }).selectOption({ label: 'E2E Первый' });
        const service = desk.getByLabel('Услуга', { exact: true });
        await expect(service.locator('option', { hasText: 'Стрижка' })).toHaveCount(1);
        expect(await service.innerText()).not.toContain('777');
        await service.selectOption({ label: 'Стрижка · 30 мин' });
        const time = desk.getByLabel('Время', { exact: true });
        await expect(time).toBeEnabled({ timeout: 30_000 });
        await time.selectOption({ index: 3 });
        await desk.getByLabel('Имя клиента').fill('E2E Новый');
        await desk.getByLabel('Телефон').fill('+996555222444');
        await desk.getByRole('button', { name: 'Записать', exact: true }).click();
        await desk.waitForURL(/\/administrator\/booking\/[0-9a-f-]{36}/, { timeout: 60_000 });
        created = new URL(desk.url()).pathname.split('/').at(-1) ?? '';
        const card = desk.getByTestId('desk-booking-card');
        await expect(card).toContainText('E2E Новый', { timeout: 60_000 });
        await expect(card.getByTestId('desk-phone')).not.toContainText('222444');
        await expect(card).not.toContainText('777');
        await expect(card).toContainText('E2E Админ');
    });

    await test.step('переносит её и отменяет с причиной', async () => {
        const before = await status(created);
        await waitForHydration(desk);
        await desk.getByRole('button', { name: 'Перенести или сменить мастера' }).click();
        const sheet = desk.getByTestId('move-sheet');
        await pickStripDay(desk, businessDate(2));
        await sheet.getByRole('radio', { name: 'E2E Вторая' }).check({ timeout: 60_000 });
        await sheet.getByTestId('slot-grid').getByRole('radio').last().click();
        await sheet.getByRole('radio', { name: 'Мастер не сможет принять' }).check();
        const told = sheet.getByLabel('Клиент знает о переносе и согласен');
        if (await told.isVisible()) await told.check();
        await desk.getByTestId('move-confirm').click();
        await expect(sheet).toBeHidden({ timeout: 30_000 });
        const moved = await status(created);
        expect(moved.start_at).not.toBe(before.start_at);
        expect(moved.staff_id).not.toBe(before.staff_id);

        await desk.getByRole('button', { name: 'Отменить запись', exact: true }).click({ timeout: 30_000 });
        const reason = desk.getByRole('dialog');
        await reason.getByRole('radio', { name: 'Мастер не сможет принять' }).check();
        await reason.getByRole('button', { name: 'Отменить запись', exact: true }).click();
        await expect(reason).toBeHidden({ timeout: 30_000 });
        await expect.poll(async () => (await status(created)).status).toBe('cancelled');
    });

    await test.step('добавляет клиента, а базу не видит', async () => {
        await open(desk, '/administrator');
        const form = desk.getByRole('dialog');
        const add = async (name: string, phone: string) => {
            await desk.getByTestId('desk-client-add').click({ timeout: 60_000 });
            await form.getByLabel('Имя').fill(name);
            await form.getByLabel('Телефон').fill(phone);
            await form.getByTestId('client-add-submit').click();
        };
        await add('E2E Добавленная', '555 333 555');
        await expect(desk.getByText('Клиент добавлен: E2E Добавленная')).toBeVisible({ timeout: 30_000 });
        await expect(form).toHaveCount(0);
        // A known number: neither the name behind it nor a card to open.
        await add('E2E Другое имя', '555 333 555');
        await expect(form).toContainText('Этот номер уже есть в базе салона.', { timeout: 30_000 });
        await expect(form).not.toContainText('E2E Добавленная');
        await expect(form.getByTestId('client-add-open')).toHaveCount(0);

        await open(owner, '/dashboard/clients');
        await expect(owner.getByText('E2E Добавленная').first()).toBeVisible({ timeout: 60_000 });
        await expect(owner.getByText('E2E Другое имя')).toHaveCount(0);
    });

    await test.step('показывает клиенту у стойки QR мастера, и только из своего филиала', async () => {
        await open(desk, '/administrator');
        await desk.getByRole('link', { name: 'QR мастера' }).click({ timeout: 60_000 });
        const code = desk.getByRole('dialog', { name: 'QR-код для записи' });
        const address = code.getByTestId('qr-url');
        await expect(code.getByRole('img', { name: 'QR-код: E2E Вторая' })).toBeVisible({ timeout: 60_000 });
        await expect(address).toContainText('?staff=');
        const before = await address.textContent();
        await expect(code.getByRole('option', { name: /E2E Дальний/ })).toHaveCount(0);
        await code.getByLabel('Чей QR-код').selectOption({ label: 'E2E Первый · E2E Центр' });
        await expect(code.getByRole('img', { name: 'QR-код: E2E Первый' })).toBeVisible();
        expect(await address.textContent()).not.toBe(before);
    });

    await test.step('подтверждает ждущую, отмечает «Пришёл» и открывает один номер', async () => {
        await open(desk, `/administrator/booking/${salon.hold}`);
        await desk.getByRole('button', { name: 'Подтвердить запись' }).click({ timeout: 60_000 });
        await expect.poll(async () => (await status(salon.hold)).status).toBe('confirmed');

        await open(desk, `/administrator/booking/${salon.past}`);
        const phone = desk.getByTestId('desk-phone');
        await expect(phone).not.toContainText('700000411', { timeout: 60_000 });
        await desk.getByRole('button', { name: 'Показать номер' }).click();
        await expect(phone).toContainText(PHONE, { timeout: 30_000 });
        await desk.getByRole('button', { name: 'Пришёл', exact: true }).click();
        await expect.poll(async () => (await status(salon.past)).status).toBe('paid');
        await expect(desk.getByTestId('desk-booking-card')).not.toContainText('777');

        await open(owner, '/dashboard/staff');
        const row = owner.getByTestId('administrator-row');
        await expect(row).toContainText('E2E Админ', { timeout: 60_000 });
        await expect(row).toContainText('Номеров клиентов открыто за 30 дней: 1');
        await expect(row).toContainText('Клиентов добавлено за 30 дней: 1');
    });

    await shots(browser, salon.admin, salon.desk, [
        ['day', `/administrator?day=${businessDate(-1)}`, 'desk-booking'], ['booking', `/administrator/booking/${salon.hold}`, 'desk-booking-card'],
        ['new', '/administrator/new', 'administrator-cabinet'], ['queue', '/administrator/queue', 'administrator-cabinet'],
        ['add-client', '/administrator', 'desk-client-add', 'client-add-submit'],
    ]);
    await shots(browser, salon.admin, salon.owner, [['owner-staff', '/dashboard/staff', 'administrators']]);

    await test.step('другой филиал закрыт', async () => {
        const move = { data: { staff_id: salon.master, start_at: new Date(Date.now() + 96 * 3_600_000).toISOString(), reason_code: 'mistake', request_id: crypto.randomUUID() } };
        for (const [path, data] of [['phone', {}], ['attendance', { attended: true }], ['confirm', {}]] as const) {
            expect((await desk.request.post(`/api/administrator/bookings/${salon.foreign}/${path}`, { data })).status(), path).toBe(404);
        }
        const cancel = await desk.request.post(`/api/bookings/${salon.foreign}/cancel`, { data: { reason_code: 'mistake' } });
        expect([403, 404], `cancel ${cancel.status()}`).toContain(cancel.status());
        const moved = await desk.request.post(`/api/bookings/${salon.foreign}/move`, move);
        expect([400, 403, 404], `move ${moved.status()}`).toContain(moved.status());
        const history = await desk.request.get(`/api/bookings/${salon.foreign}/history`);
        expect([403, 404], `history ${history.status()}`).toContain(history.status());
        expect((await desk.request.get(`/api/administrator/queue?branch_id=${salon.other}`)).ok()).toBe(false);
        expect((await desk.request.post('/api/administrator/clients', { data: { branch_id: salon.other, name: 'E2E Чужой филиал', phone: '+996555333556' } })).status()).toBe(403);
        await open(desk, `/administrator/booking/${salon.foreign}`);
        await expect(desk.getByTestId('desk-booking-card')).toHaveCount(0);
        await expect(desk.getByText('E2E Чужой')).toHaveCount(0);
        expect((await status(salon.foreign)).status).toBe('confirmed');
    });

    await test.step('деньги, отчёты, клиенты, настройки и выгрузка закрыты', async () => {
        for (const path of ['', '/bookings', '/finance', '/analytics', '/clients', '/staff', '/services', '/settings', '/settings/sections', '/billing', '/visit-packages', '/assistant']) {
            await desk.goto(`/dashboard${path}`);
            await expect(desk.getByRole('heading', { name: 'Нет доступа к кабинету управления' }), path).toBeVisible({ timeout: 60_000 });
            await expect(desk.getByRole('link', { name: 'Финансы' }), path).toHaveCount(0);
        }
        // Each with the parameters the owner's screen sends: 403 is about the person, not about the request.
        const period = `dateFrom=${businessDate(-7)}&dateTo=${businessDate(0)}`;
        for (const path of [
            'finance/all', `finance/cash-report?date=${businessDate(0)}`, `finance/lines?${period}`, `finance/packages?${period}`, `finance/payouts?${period}`, `finance/${salon.master}/stats`, `staff/${salon.master}/payouts?${period}`,
            `staff/${salon.master}/finance?date=${businessDate(0)}`, `staff/${salon.master}/finance/stats`, 'reports', 'overview', 'analytics/overview', 'rankings', 'billing', 'contact-settings', 'sections', 'weekly-digest', 'visit-packages',
            'visit-package-plans', 'administrators', 'staff', 'services', 'booking-cancel-setting', `queue?branch_id=${salon.centre}`, ...(process.env.SUPPLIES_ENABLED === 'true' ? ['supplies', `supplies/history?branchId=${salon.centre}`] : []),
            // A feature that is off in this environment answers 503 to everybody, before any question of rights.
            ...(process.env.DAY_OFF_PICKS_ENABLED === 'true' ? ['days-off'] : []),
        ]) expect((await desk.request.get(`/api/dashboard/${path}`)).status(), path).toBe(403);
        expect((await desk.request.get(`/api/mobile/manager/bookings?bizId=${salon.biz}&scope=today`)).status()).toBe(403);
        const key = `p:${PHONE}`;
        for (const [path, data] of [['clients', {}], ['clients/card', { key }], ['clients/audit', { key }], ['clients/lookup', { q: 'E2E' }], ['clients/pinned', { bookingIds: [salon.past] }],
            ['clients/import', { rows: [{ name: 'E2E Списком', phone: '+996555333557' }], apply: true }]] as const) {
            expect((await desk.request.post(`/api/dashboard/${path}`, { data: { bizId: salon.biz, ...data } })).status(), path).toBe(403);
        }
        for (const [method, path, data] of [
            ['post', '/api/dashboard/administrators/invitations', { all_branches: true, branch_ids: [], user_id: null }], ['patch', `/api/dashboard/administrators/${salon.desk.id}`, { all_branches: true, branch_ids: [] }],
            ['post', `/api/staff/${salon.master}/time-off`, { from: businessDate(5), to: businessDate(5), closeWithBookings: true }], ['get', '/api/branches/closures', undefined],
            ['post', '/api/branches/closures', { branchIds: [salon.centre], from: businessDate(5), to: businessDate(5), closeWithBookings: true }], ['patch', '/api/branches/closures', { ids: [salon.centre] }],
            ['post', `/api/staff/${salon.master}/dismiss`, {}],
            ['post', `/api/bookings/${salon.past}/mark-attendance`, { attended: true }],
        ] as const) {
            const response = await desk.request[method](path, { data });
            expect(response.status(), path).toBeGreaterThanOrEqual(400);
            expect(response.status(), path).toBeLessThan(500);
        }
    });

    await test.step('прямое чтение через REST своей сессией не даёт записей и денег', async () => {
        const anon = readRequiredEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY');
        const own = createClient(supabaseUrl(), anon, { auth: { persistSession: false } });
        const { error } = await own.auth.signInWithPassword({ email: salon.desk.email, password: readRequiredEnv('E2E_TEST_PASSWORD') });
        if (error) throw new Error(`E2E sign-in: ${error.message}`);
        for (const table of ['bookings', 'booking_events', 'staff_shifts', 'business_admins', 'business_admin_invitations', 'business_admin_log']) {
            const answer = await own.from(table).select('*').limit(5);
            expect(answer.error ? [] : answer.data, table).toEqual([]);
        }
        const rights = await own.from('branch_admins').select('branch_id, user_id');
        expect(rights.data).toEqual([{ branch_id: salon.centre, user_id: salon.desk.id }]);
        expect((await own.from('branch_admins').insert({ branch_id: salon.other, user_id: salon.desk.id })).error).not.toBeNull();
        expect((await own.rpc('administrator_client_phone', { p_booking: salon.hold, p_actor: salon.desk.id })).error).not.toBeNull();
        expect((await own.rpc('administrator_add_client', { p_branch: salon.centre, p_actor: salon.desk.id, p_name: 'E2E', p_phone: '+996555333558' })).error).not.toBeNull();
    });

    await test.step('снятие действует со следующего запроса', async () => {
        await open(desk, `/administrator/booking/${salon.hold}`);
        await expect(desk.getByTestId('desk-booking-card')).toBeVisible({ timeout: 60_000 });
        await owner.getByTestId('administrator-row').getByRole('button', { name: 'Снять' }).click();
        await owner.getByRole('dialog').getByRole('button', { name: 'Снять' }).click();
        await expect(owner.getByTestId('administrator-row')).toHaveCount(0, { timeout: 30_000 });
        // The page is still open with its buttons; the server already says no.
        await desk.getByRole('button', { name: 'Показать номер' }).click();
        await expect(desk.getByRole('alert').first()).toBeVisible({ timeout: 30_000 });
        await expect(desk.getByTestId('desk-phone')).not.toContainText('700000411');
        const cancel = await desk.request.post(`/api/bookings/${salon.hold}/cancel`, { data: { reason_code: 'mistake' } });
        expect([403, 404]).toContain(cancel.status());
        expect((await status(salon.hold)).status).toBe('confirmed');
        expect((await desk.request.post('/api/administrator/clients', { data: { branch_id: salon.centre, name: 'E2E После снятия', phone: '+996555333559' } })).status()).toBe(403);
        // The used link gives nothing back.
        const again = await desk.request.post('/api/administrator/invitation/accept', { data: { token: new URL(link).hash.slice(1) } });
        expect(again.ok()).toBe(false);
        await open(desk, '/administrator');
        await expect(desk.getByRole('heading', { name: 'У вас нет доступа администратора' })).toBeVisible({ timeout: 60_000 });
    });
});
