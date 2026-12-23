/**
 * E2E: владелец выключает раздел «Финансы» (docs/BUSINESS_SECTIONS.md, «Финансы выключены»).
 * - нельзя выключить при открытой смене и при долге мастеру; ссылка ведёт к выплате с готовой суммой;
 * - выключено: у мастера нет смены, он сам отмечает «Пришёл»; в «Финансах» — «Раздел выключен» и прошлые периоды;
 * - включили снова: отчёт называет дни без сумм.
 *
 * Свой салон, владелец и мастер на каждый запуск: выключенный раздел не мешает другим сценариям.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { signInWithEmailSeed } from './authHelpers';
import { expect, test, waitForHydration, type Browser, type Page } from './fixtures';
import { addShiftClient, confirmShiftClose, ensureShiftOpen, publishedWeek } from './flows';
import { getBaseUrl, readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('finance-section.spec.ts', ['E2E_TEST_PASSWORD', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);

type Salon = { staffId: string; owner: string; master: string };

/** A salon of its own with one master and his visit that has begun and has no amount yet. */
async function createSalon(): Promise<Salon> {
    const admin: SupabaseClient = createClient(process.env.E2E_SUPABASE_AUTH_URL || readRequiredEnv('NEXT_PUBLIC_SUPABASE_URL'),
        readRequiredEnv('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
    const tag = Date.now();
    const user = async (role: string, fullName: string) => {
        const email = `e2e-finance-${role}-${tag}@kezek.test`;
        const { data, error } = await admin.auth.admin.createUser({ email, password: readRequiredEnv('E2E_TEST_PASSWORD'), email_confirm: true, user_metadata: { full_name: fullName } });
        if (error || !data.user) throw new Error(`E2E account: ${error?.message}`);
        return { email, id: data.user.id };
    };
    const insert = async (table: string, row: Record<string, unknown> | Record<string, unknown>[], returns = false): Promise<string> => {
        const query = admin.from(table).insert(row);
        const { data, error } = returns ? await query.select('id').single() : await query.then((result) => ({ data: null, error: result.error }));
        if (error) throw new Error(`E2E ${table}: ${error.message}`);
        return (data as { id: string } | null)?.id ?? '';
    };
    const owner = await user('owner', 'E2E Владелец финансов');
    const master = await user('master', 'E2E Мастер финансов');
    const bizId = await insert('businesses', { name: 'E2E Салон без финансов', slug: `e2e-finance-${tag}`, tz: 'Asia/Bishkek', is_approved: true, owner_id: owner.id, shift_open_radius_m: null }, true);
    const { data: role, error: roleError } = await admin.from('roles').select('id').eq('key', 'owner').single();
    if (roleError) throw new Error(`E2E roles: ${roleError.message}`);
    await insert('user_roles', { user_id: owner.id, biz_id: bizId, role_id: role.id });
    const branchId = await insert('branches', { biz_id: bizId, name: 'E2E Филиал', address: 'Бишкек, ул. Тестовая, 2', is_active: true }, true);
    const serviceId = await insert('services', { biz_id: bizId, branch_id: branchId, name_ru: 'Стрижка', duration_min: 30, price_from: 500, price_to: 500, active: true }, true);
    const staffId = await insert('staff', { biz_id: bizId, branch_id: branchId, full_name: 'E2E Мастер финансов', is_active: true, user_id: master.id, email: master.email, percent_master: 60, percent_salon: 40 }, true);
    await insert('staff_branch_assignments', { biz_id: bizId, staff_id: staffId, branch_id: branchId, valid_from: '2026-01-01' });
    await insert('service_staff', { service_id: serviceId, staff_id: staffId, is_active: true });
    const intervals = [{ start: '00:00', end: '23:59' }];
    await insert('branch_working_hours', [0, 1, 2, 3, 4, 5, 6].map((day) => ({ biz_id: bizId, branch_id: branchId, day_of_week: day, intervals, breaks: [] })));
    await insert('staff_schedule_versions', publishedWeek({ biz_id: bizId, branch_id: branchId, staff_id: staffId }, intervals));
    // An hour ago, but not before today's midnight in Bishkek (UTC+6): a visit of the day before the switch is not the master's to mark.
    const zone = 6 * 3_600_000;
    const midnight = Math.floor((Date.now() + zone) / 86_400_000) * 86_400_000 - zone;
    const start = Math.max(Date.now() - 60 * 60_000, midnight);
    await insert('bookings', {
        biz_id: bizId, branch_id: branchId, service_id: serviceId, staff_id: staffId, client_name: 'E2E Без суммы', client_phone: '+996700000301', status: 'confirmed',
        start_at: new Date(start).toISOString(), end_at: new Date(start + 30 * 60_000).toISOString(), source: 'dashboard',
    });
    return { staffId, owner: owner.email, master: master.email };
}

async function pageOf(browser: Browser, email: string): Promise<Page> {
    const page = await (await browser.newContext({ baseURL: getBaseUrl() })).newPage();
    await signInWithEmailSeed(page, email);
    return page;
}

async function open(page: Page, path: string) {
    await page.goto(path);
    await waitForHydration(page);
}

/** «Финансы» on the sections screen: the switch answers with a dialog, the reasons or the question. */
async function pressFinance(page: Page) {
    await open(page, '/dashboard/settings/sections');
    await page.getByTestId('section-switch-finance').click();
}

test('владелец выключает «Финансы»: отказы, «Пришёл» мастера, дни без сумм', async ({ browser }) => {
    test.setTimeout(300_000);
    const salon = await createSalon();
    const owner = await pageOf(browser, salon.owner);
    const master = await pageOf(browser, salon.master);

    await test.step('открытая смена: выключить нельзя', async () => {
        await open(master, '/staff/finance');
        await ensureShiftOpen(master);
        await addShiftClient(master, { name: 'Клиент смены', service: 'Стрижка', amount: 1000 });
        await pressFinance(owner);
        await expect(owner.getByTestId('finance-off-blocked-shifts')).toContainText('E2E Мастер финансов');
        await owner.getByRole('button', { name: 'Понятно' }).click();
    });

    await test.step('долг мастеру: ссылка открывает выплату с готовой суммой', async () => {
        await master.getByRole('button', { name: /^Текущая смена/ }).first().click();
        await confirmShiftClose(master);
        await expect(master.getByText('Закрыта', { exact: true })).toBeVisible({ timeout: 20_000 });
        await pressFinance(owner);
        // «Всё время» asks from 2020: the business never switched finance off, so there is nothing to warn about.
        const answered = master.waitForResponse((response) => response.url().includes('/api/me/finance-off-periods') && response.url().includes('from=2020-01-01'));
        await master.getByRole('button', { name: /^Статистика/ }).first().click();
        await master.getByRole('button', { name: 'Всё время', exact: true }).click();
        expect((await answered).status()).toBe(200);
        await expect(master.getByTestId('finance-off-unknown')).toHaveCount(0);
        await expect(master.getByTestId('finance-off-note')).toHaveCount(0);
        await expect(owner.getByTestId('finance-off-blocked-debts')).toContainText('E2E Мастер финансов');
        await owner.getByRole('link', { name: 'Записать выплату' }).click();
        await owner.waitForURL(/\/finance\/stats\?payout=600/, { waitUntil: 'commit' });
        const payouts = owner.getByTestId('staff-payouts');
        await expect(payouts.locator('input[type="number"], input[inputmode="decimal"]').first()).toHaveValue('600', { timeout: 30_000 });
        // Nothing is recorded until the owner presses «Записать».
        await waitForHydration(owner);
        await payouts.getByRole('button', { name: 'Записать', exact: true }).click();
        await expect(payouts).toContainText('Выплата записана', { timeout: 20_000 });
    });

    await test.step('выключено', async () => {
        await pressFinance(owner);
        const dialog = owner.getByRole('dialog');
        await expect(dialog.getByTestId('sections-finance-lost')).toContainText('внести их позже нельзя');
        await dialog.getByRole('button', { name: 'Выключить', exact: true }).click();
        await expect(owner.getByText('Сохранено').first()).toBeVisible({ timeout: 20_000 });

        await open(owner, '/dashboard/finance');
        await expect(owner.getByText('Раздел «Финансы» выключен').first()).toBeVisible();
        await owner.getByRole('link', { name: 'Посмотреть прошлые периоды' }).click();
        await owner.waitForURL(/past=1/, { waitUntil: 'commit' });
        await expect(owner.getByText('прошлые периоды можно только смотреть')).toBeVisible({ timeout: 30_000 });
        // Today has a closed shift, so there are sums, and the note does not deny them.
        await expect(owner.getByTestId('finance-off-note').first()).toContainText('раздел «Финансы» выключен.', { timeout: 30_000 });
        await expect(owner.getByTestId('finance-off-note').first()).not.toContainText('сумм нет');
    });

    await test.step('мастер отмечает свой визит сам', async () => {
        await open(master, '/staff/finance');
        await expect(master.getByText('Раздел «Финансы» выключен').first()).toBeVisible();
        await expect(master.getByRole('button', { name: 'Открыть смену' })).toHaveCount(0);
        await open(master, '/staff/bookings');
        await expect(master.getByTestId('own-visit-hint')).toBeVisible();
        const mark = master.getByTestId('own-visit-mark');
        if (!(await mark.first().isVisible())) await master.getByRole('button', { name: /Прошедшие/ }).click();
        await mark.first().click();
        await master.getByRole('dialog').getByRole('button', { name: 'Пришёл', exact: true }).click();
        await expect(master.getByText('Визит отмечен')).toBeVisible({ timeout: 20_000 });
        await expect(mark).toHaveCount(0, { timeout: 20_000 });
    });

    await test.step('включили снова: день без сумм назван, смена открывается', async () => {
        await open(owner, '/dashboard/finance');
        await owner.getByTestId('section-turn-on').click();
        await expect(owner.getByTestId('finance-off-note').first()).toContainText('Визитов без сумм: 1.', { timeout: 40_000 });
        await open(master, '/staff/bookings');
        await expect(master.getByTestId('own-visit-hint')).toHaveCount(0);
    });

    await owner.context().close();
    await master.context().close();
});
