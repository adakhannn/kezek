/**
 * Business isolation (audit A12): the owner of business A calls the cabinet routes with the ids of business B
 * (isolationMatrix.ts). Every answer is 403 or 404, says nothing of B, and no row of B changes.
 *
 * Business B is written here with the service key of the LOCAL stack: fixed ids, not approved (no public page shows it), no
 * owner. It stays in the disposable database, because issued invoices cannot be deleted.
 */
import { randomUUID } from 'node:crypto';

import { type APIRequestContext, request } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { createSessionCookies } from './authHelpers';
import { expect, test } from './fixtures';
import { type ForeignId, ISOLATION_CASES, type IsolationCase } from './isolationMatrix';
import { getBaseUrl, readRequiredEnv, skipIfMissingE2EEnv } from './testEnv';

skipIfMissingE2EEnv('business-isolation.spec.ts', [
    'E2E_TEST_MANAGER_EMAIL', 'E2E_TEST_SUPER_ADMIN_EMAIL', 'SUPABASE_SERVICE_ROLE_KEY', 'E2E_TEST_BUSINESS_ID', 'E2E_TEST_BRANCH_ID', 'E2E_TEST_STAFF_ID',
]);

const id = (n: number) => `e2e0b000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BUSINESS = id(1);
/** In every name of B: an answer that holds it leaks. */
const MARK = 'Чужой салон';

const FOREIGN: Record<ForeignId, string> = {
    branch: id(11), service: id(21), staff: id(31), promotion: id(41), booking: id(51), plan: id(61), package: id(62),
    packageUse: id(63), shift: id(71), invoice: id(81), supplyRound: id(91), supplyItem: id(92), dayOffClaim: id(101),
    // Written by the sale itself (sellCertificateOfB): nobody may insert a certificate.
    certificate: '',
};
/** The super administrator of scripts/e2e-seed.mjs: may act for a business that has no owner. */
const PLATFORM = 'e2e00000-0000-4000-8000-0000000000a4';
/** Rows of the fixture business A (scripts/e2e-seed.mjs). */
const OWN = {
    branch: process.env.E2E_TEST_BRANCH_ID ?? '',
    staff: process.env.E2E_TEST_STAFF_ID ?? '',
    service: 'e2e00000-0000-4000-8000-000000000021',
    client: 'e2e00000-0000-4000-8000-0000000000a3',
};

const DAY_MS = 86_400_000;
const day = (offset: number) => new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);

/** Tables of B compared before and after the calls. */
const TABLES = [
    'branches', 'services', 'staff', 'bookings', 'branch_promotions', 'visit_package_plans', 'staff_shifts', 'staff_payouts', 'staff_time_off',
    'billing_invoices', 'supply_rounds', 'supply_items', 'staff_day_off_claims',
] as const;

async function writeBusinessB(db: SupabaseClient): Promise<void> {
    /** Inserts the row when `key` finds none: guards of some tables refuse a second insert before the conflict is seen. */
    const put = async (table: string, row: Record<string, unknown>, key: string[] = ['id']) => {
        const match = Object.fromEntries(key.map((column) => [column, row[column]]));
        const found = await db.from(table).select(key[0]).match(match).limit(1);
        const { error } = found.error || found.data.length > 0 ? found : await db.from(table).insert(row);
        if (error) throw new Error(`Business B, ${table}: ${error.message}`);
    };
    const place = { biz_id: BUSINESS, branch_id: FOREIGN.branch };
    await put('businesses', { id: BUSINESS, name: MARK, slug: 'e2e-foreign-salon', tz: 'Asia/Bishkek', is_approved: false, branch_limit: 5 });
    await put('branches', { id: FOREIGN.branch, biz_id: BUSINESS, name: `${MARK} филиал`, address: `${MARK} адрес`, is_active: true });
    await put('services', { id: FOREIGN.service, ...place, name_ru: `${MARK} услуга`, duration_min: 30, price_from: 500, price_to: 500, active: true });
    await put('staff', { id: FOREIGN.staff, ...place, full_name: `${MARK} мастер`, is_active: true, percent_master: 60, percent_salon: 40 });
    await put('staff_branch_assignments', { biz_id: BUSINESS, staff_id: FOREIGN.staff, branch_id: FOREIGN.branch, valid_from: '2026-01-01' }, ['staff_id']);
    await put('service_staff', { service_id: FOREIGN.service, staff_id: FOREIGN.staff, is_active: true }, ['service_id', 'staff_id']);
    await put('bookings', {
        id: FOREIGN.booking, ...place, service_id: FOREIGN.service, staff_id: FOREIGN.staff, client_name: `${MARK} клиент`, client_phone: '+996700000901',
        status: 'confirmed', start_at: `${day(-1)}T06:00:00Z`, end_at: `${day(-1)}T06:30:00Z`, source: 'dashboard',
    });
    await put('branch_promotions', {
        id: FOREIGN.promotion, ...place, promotion_type: 'first_visit_discount', params: { discount_percent: 20 }, title_ru: `${MARK} акция`, is_active: true,
    });
    await put('visit_package_plans', {
        id: FOREIGN.plan, biz_id: BUSINESS, name_ru: `${MARK} карта`, visit_count: 5, validity_days: 90, discount_type: 'percent', discount_value: 30, is_active: true,
    });
    await put('client_visit_packages', {
        id: FOREIGN.package, client_id: OWN.client, plan_id: FOREIGN.plan, remaining_visits: 4, visits_total: 5, valid_until: day(30),
        discount_type: 'percent', discount_value: 30, kind: 'discount_card', plan_name_ru: `${MARK} карта`,
    });
    await put('client_visit_package_uses', { id: FOREIGN.packageUse, client_visit_package_id: FOREIGN.package, booking_id: FOREIGN.booking });
    await put('staff_shifts', {
        id: FOREIGN.shift, ...place, staff_id: FOREIGN.staff, shift_date: day(-1), status: 'closed', opened_at: `${day(-1)}T03:00:00Z`,
        closed_at: `${day(-1)}T12:00:00Z`, percent_master: 60, percent_salon: 40, hours_worked: 9,
    });
    await put('billing_invoices', {
        id: FOREIGN.invoice, number: 'KZ-2020-000001', biz_id: BUSINESS, plan_code: 'start', billing_cycle: 'month', period_kind: 'new', price_tyiyn: 100,
        total_tyiyn: 100, tax_line: {}, seller: {}, buyer: { name: MARK }, offer_version: 'e2e', due_at: `${day(5)}T00:00:00Z`,
    });
    await put('staff_time_off', {
        id: id(100), biz_id: BUSINESS, staff_id: FOREIGN.staff, date_from: day(3), date_to: day(3), kind: 'day_off', created_by: OWN.client,
    });
    await put('staff_day_off_claims', {
        id: FOREIGN.dayOffClaim, biz_id: BUSINESS, staff_id: FOREIGN.staff, day: day(3), status: 'active', source: 'self', created_by: OWN.client, time_off_id: id(100),
    });
    await put('supply_rounds', { id: FOREIGN.supplyRound, ...place, status: 'open' });
    await put('supply_items', {
        id: FOREIGN.supplyItem, round_id: FOREIGN.supplyRound, ...place, name: `${MARK} краска`, name_key: `${MARK} краска`.toLowerCase(),
        created_by: OWN.client, created_by_kind: 'manager',
    });
}

/** The tables of certificates are closed even to the service key: the sale and the reading go through the commands of the owner. */
async function certificateOfB(db: SupabaseClient, command: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await db.rpc(command, { p_biz_id: BUSINESS, p_actor_id: PLATFORM, ...args });
    if (error) throw new Error(`Business B, ${command}: ${error.message}`);
    return data;
}

async function sellCertificateOfB(db: SupabaseClient): Promise<void> {
    // The same request id finds the certificate of the former run.
    const sold = await certificateOfB(db, 'sell_gift_certificate', {
        p_amount: 1000, p_payment_method: 'cash', p_branch_id: FOREIGN.branch, p_recipient_name: MARK, p_giver_name: null, p_request_id: id(111),
    }) as { certificate: { id: string } };
    FOREIGN.certificate = sold.certificate.id;
}

async function rowsOfB(db: SupabaseClient): Promise<Record<string, unknown>> {
    const rows: Record<string, unknown> = {};
    for (const table of TABLES) {
        const { data, error } = await db.from(table).select('*').eq('biz_id', BUSINESS).order('id');
        if (error) throw new Error(`Business B, ${table}: ${error.message}`);
        rows[table] = data;
    }
    for (const [table, column, value] of [
        ['client_visit_packages', 'id', FOREIGN.package], ['client_visit_package_uses', 'id', FOREIGN.packageUse],
        ['client_visit_packages', 'plan_id', FOREIGN.plan], ['service_staff', 'staff_id', FOREIGN.staff], ['service_staff', 'service_id', FOREIGN.service],
    ]) {
        const { data, error } = await db.from(table).select('*').eq(column, value);
        if (error) throw new Error(`Business B, ${table}: ${error.message}`);
        rows[`${table}.${column}`] = data;
    }
    rows.certificate = await certificateOfB(db, 'read_gift_certificate', { p_certificate_id: FOREIGN.certificate });
    return rows;
}

function fill(text: string): string {
    return text
        .replaceAll('{tomorrowNoon}', `${day(1)}T06:00:00Z`)
        .replaceAll('{tomorrow}', day(1))
        .replaceAll('{nextYears}', day(800))
        .replaceAll('{yesterday}', day(-1))
        .replace(/\{own:(\w+)\}/g, (_, name: keyof typeof OWN) => OWN[name])
        .replace(/\{(\w+)\}/g, (_, name: ForeignId) => FOREIGN[name]);
}

async function call(api: APIRequestContext, item: IsolationCase) {
    return api.fetch(`/api/${fill(item.path)}`, {
        method: item.method,
        headers: { 'Idempotency-Key': randomUUID() },
        ...(item.method === 'GET' || item.body === undefined ? {} : { data: JSON.parse(fill(JSON.stringify(item.body))) as object }),
    });
}

test.describe('Изоляция бизнесов: владелец одного салона с id другого', () => {
    test.describe.configure({ mode: 'serial', timeout: 600_000 });

    let db: SupabaseClient;
    let api: APIRequestContext;

    test.beforeAll(async () => {
        db = createClient(process.env.E2E_SUPABASE_AUTH_URL || readRequiredEnv('NEXT_PUBLIC_SUPABASE_URL'),
            readRequiredEnv('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
        await writeBusinessB(db);
        await sellCertificateOfB(db);
        api = await request.newContext({
            baseURL: getBaseUrl(),
            extraHTTPHeaders: { origin: getBaseUrl() },
            storageState: { cookies: await createSessionCookies(readRequiredEnv('E2E_TEST_MANAGER_EMAIL')), origins: [] },
        });
    });

    test.afterAll(async () => {
        await api?.dispose();
    });

    test('свои записи тем же входом открываются', async () => {
        // Without this the refusals below could mean only that the sign-in does not work.
        for (const path of [`dashboard/services/${OWN.service}`, `dashboard/branches/${OWN.branch}`, `dashboard/staff/${OWN.staff}`]) {
            expect((await api.get(`/api/${path}`)).status(), path).toBe(200);
        }
    });

    test('чужие записи не читаются и не меняются', async () => {
        const before = await rowsOfB(db);
        for (const item of ISOLATION_CASES.filter((each) => !each.needs || process.env[each.needs] === 'true')) {
            const name = `${item.method} /api/${item.path}`;
            const response = await call(api, item);
            const text = await response.text();
            expect.soft([403, 404], `${name}: ${response.status()} ${text.slice(0, 200)}`).toContain(response.status());
            // A route that does not exist answers 404 too, with a page.
            expect.soft(response.headers()['content-type'] ?? '', name).toContain('application/json');
            expect.soft(text, name).not.toContain(MARK);
        }
        expect(await rowsOfB(db)).toEqual(before);
    });
});
