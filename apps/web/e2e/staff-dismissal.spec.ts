/**
 * E2E: кто может уволить и что уходит вместе с карточкой (docs/api/STAFF_AND_FINANCE.md, dismiss).
 * - держатель старой роли admin не может уволить, выключить или удалить администратора филиала и владельца;
 * - владелец увольняет свою карточку мастера и по-прежнему видит записи;
 * - владелец увольняет держателя роли admin: кабинет для него закрывается.
 *
 * Свой салон на каждый запуск: права общих аккаунтов не меняются.
 */
import { createClient } from '@supabase/supabase-js';

import { signInWithEmailSeed } from './authHelpers';
import { expect, test, type Browser, type Page } from './fixtures';
import { openBookingsTab } from './flows';
import { getBaseUrl, readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('staff-dismissal.spec.ts', ['E2E_TEST_PASSWORD', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);

const PEOPLE = ['owner', 'bizadmin', 'desk'] as const;
type Person = typeof PEOPLE[number];

async function createSalon() {
    const admin = createClient(process.env.E2E_SUPABASE_AUTH_URL || readRequiredEnv('NEXT_PUBLIC_SUPABASE_URL'),
        readRequiredEnv('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
    const tag = Date.now();
    const insert = async (table: string, row: Record<string, unknown>): Promise<string> => {
        const { data, error } = await admin.from(table).insert(row).select('*').single();
        if (error) throw new Error(`E2E ${table}: ${error.message}`);
        return String((data as { id?: string }).id ?? '');
    };
    const users = {} as Record<Person, { id: string; email: string; card: string }>;
    for (const person of PEOPLE) {
        const email = `e2e-dismissal-${person}-${tag}@kezek.test`;
        const { data, error } = await admin.auth.admin.createUser({ email, password: readRequiredEnv('E2E_TEST_PASSWORD'), email_confirm: true, user_metadata: { full_name: `E2E ${person}` } });
        if (error || !data.user) throw new Error(`E2E account: ${error?.message}`);
        users[person] = { id: data.user.id, email, card: '' };
    }
    const biz = await insert('businesses', { name: 'E2E Салон увольнений', slug: `e2e-dismissal-${tag}`, tz: 'Asia/Bishkek', is_approved: true, owner_id: users.owner.id });
    const { data: roles, error } = await admin.from('roles').select('id, key');
    if (error) throw new Error(`E2E roles: ${error.message}`);
    const roleId = (key: string) => roles.find((role) => role.key === key)?.id as string;
    for (const person of ['owner', 'bizadmin'] as const) await insert('user_roles', { user_id: users[person].id, biz_id: biz, role_id: roleId(person === 'bizadmin' ? 'admin' : person) });
    const branch = await insert('branches', { biz_id: biz, name: 'E2E Филиал', address: 'Бишкек, ул. Тестовая, 3', is_active: true });
    const service = await insert('services', { biz_id: biz, branch_id: branch, name_ru: 'Стрижка', duration_min: 30, price_from: 500, price_to: 500, active: true });
    for (const person of PEOPLE) {
        users[person].card = await insert('staff', { biz_id: biz, branch_id: branch, full_name: `E2E ${person}`, is_active: true, user_id: users[person].id, percent_master: 60, percent_salon: 40 });
        await insert('staff_branch_assignments', { biz_id: biz, staff_id: users[person].card, branch_id: branch, valid_from: '2026-01-01' });
    }
    await insert('branch_admins', { branch_id: branch, user_id: users.desk.id });
    // Yesterday's visit: it does not stop the dismissal, and the owner keeps seeing it.
    const start = Date.now() - 24 * 3_600_000;
    await insert('bookings', {
        biz_id: biz, branch_id: branch, service_id: service, staff_id: users.owner.card, client_name: 'E2E Клиент увольнения', client_phone: '+996700000302', status: 'confirmed',
        start_at: new Date(start).toISOString(), end_at: new Date(start + 30 * 60_000).toISOString(), source: 'dashboard',
    });
    const rights = async (person: Person) => {
        const [held, branches] = await Promise.all([
            admin.from('user_roles').select('role_id').eq('biz_id', biz).eq('user_id', users[person].id),
            admin.from('branch_admins').select('branch_id').eq('user_id', users[person].id),
        ]);
        if (held.error || branches.error) throw new Error('E2E rights were not read');
        const keys = held.data.map((row) => roles.find((role) => role.id === row.role_id)?.key as string).sort();
        return { keys, branches: branches.data.length };
    };
    return { branch, users, rights };
}

async function pageOf(browser: Browser, email: string): Promise<Page> {
    const page = await (await browser.newContext({ baseURL: getBaseUrl() })).newPage();
    await signInWithEmailSeed(page, email);
    return page;
}

test('увольнение: права уходят с карточкой, владелец остаётся владельцем', async ({ browser }) => {
    test.setTimeout(240_000);
    const { branch, users, rights } = await createSalon();
    const roleAdminPage = await pageOf(browser, users.bizadmin.email);
    const owner = await pageOf(browser, users.owner.email);

    await test.step('роли admin отказ, ничего не меняется', async () => {
        for (const person of ['owner', 'desk'] as const) {
            for (const [action, data] of [['dismiss', {}], ['delete', {}], ['update', { full_name: 'E2E', branch_id: branch, is_active: false }]] as const) {
                const response = await roleAdminPage.request.post(`/api/staff/${users[person].card}/${action}`, { data });
                expect(response.status(), `${action} ${person}`).toBe(403);
                expect((await response.json()).message).toContain('только владелец');
            }
        }
        expect(await rights('desk')).toEqual({ keys: ['staff'], branches: 1 });
        expect(await rights('owner')).toEqual({ keys: ['owner', 'staff'], branches: 0 });
    });

    await test.step('владелец увольняет свою карточку и видит записи', async () => {
        expect((await owner.request.post(`/api/staff/${users.owner.card}/dismiss`)).status()).toBe(200);
        expect(await rights('owner')).toEqual({ keys: ['owner'], branches: 0 });
        await openBookingsTab(owner, 'История и поиск');
        await expect(owner.getByText('E2E Клиент увольнения').first()).toBeVisible({ timeout: 30_000 });
    });

    await test.step('владелец выключает администратора филиала в форме и увольняет держателя роли admin', async () => {
        const off = await owner.request.post(`/api/staff/${users.desk.card}/update`, { data: { full_name: 'E2E desk', branch_id: branch, is_active: false } });
        expect(off.status()).toBe(200);
        expect(await rights('desk')).toEqual({ keys: [], branches: 0 });
        expect((await owner.request.post(`/api/staff/${users.bizadmin.card}/dismiss`)).status()).toBe(200);
        expect(await rights('bizadmin')).toEqual({ keys: ['client'], branches: 0 });
        expect((await roleAdminPage.request.post(`/api/staff/${users.desk.card}/restore`)).status()).toBe(403);
    });
});
