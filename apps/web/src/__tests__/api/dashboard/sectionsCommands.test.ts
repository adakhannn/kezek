/**
 * Packages and promotions switched off (docs/BUSINESS_SECTIONS.md): the commands that create something answer 409
 * section_off before the tariff is asked; what clients hold is still served, and every command names its business.
 */
import { PATCH as promotionPATCH } from '@/app/api/dashboard/branches/[branchId]/promotions/[promotionId]/route';
import { POST as promotionPOST } from '@/app/api/dashboard/branches/[branchId]/promotions/route';
import { POST as sellPOST } from '@/app/api/dashboard/clients/[clientId]/visit-packages/route';
import { PATCH as planPATCH } from '@/app/api/dashboard/visit-package-plans/[id]/route';
import { POST as planPOST } from '@/app/api/dashboard/visit-package-plans/route';
import { POST as cancelPOST } from '@/app/api/dashboard/visit-packages/[id]/cancel/route';
import { getBizContextForManagers } from '@/lib/authBiz';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';

jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAdminClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const BIZ = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';
const KEY = '44444444-4444-4444-8444-444444444444';

let rows: Record<string, unknown>;
const writes: string[] = [];
const rpc = jest.fn();

/** Every filter returns the chain; reads answer rows[table], writes are recorded. */
const from = jest.fn((table: string) => {
    const answer = { data: rows[table] ?? null, error: null };
    const chain: Record<string, unknown> = { then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer).then(resolve) };
    for (const method of ['select', 'eq', 'in', 'is', 'order', 'limit']) chain[method] = () => chain;
    for (const method of ['insert', 'update', 'delete']) chain[method] = () => { writes.push(`${table}.${method}`); return chain; };
    chain.maybeSingle = async () => answer;
    chain.single = async () => answer;
    return chain;
});

const request = (body: unknown, headers: Record<string, string> = {}, method = 'POST') =>
    new Request('http://localhost/api', { method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const params = { params: Promise.resolve({ clientId: ID, id: ID, branchId: ID, promotionId: ID }) } as never;

const PLAN = { name_ru: '5 визитов', visit_count: 5, validity_days: 30, discount_type: 'percent', discount_value: 10, price: 4000 };
const sell = (headers?: Record<string, string>) => sellPOST(request({ plan_id: ID, branch_id: ID, expected_price: 4000 }, headers), params);
const createPlan = (headers?: Record<string, string>) => planPOST(request(PLAN, headers));
const createPromotion = (headers?: Record<string, string>) =>
    promotionPOST(request({ promotion_type: 'free_after_n_visits', params: { visit_count: 5 }, title_ru: 'Каждый 5-й' }, headers), params);
const patchPromotion = (body: unknown) => promotionPATCH(request(body, {}, 'PATCH'), params);
const patchPlan = (body: unknown) => planPATCH(request(body, {}, 'PATCH'), params);

beforeEach(() => {
    jest.clearAllMocks();
    writes.length = 0;
    rows = {
        business_sections: ['visit_packages', 'promotions'].map((section) => ({ section, is_on: false })),
        branches: { id: ID, biz_id: BIZ },
        branch_promotions: { id: ID, biz_id: BIZ, branch_id: ID, promotion_type: 'free_after_n_visits', params: { visit_count: 7 }, title_ru: 'Седьмой', is_active: false },
        visit_package_plans: { id: ID, biz_id: BIZ, is_active: true, ...PLAN },
    };
    const admin = { from, rpc };
    (getBizContextForManagers as jest.Mock).mockResolvedValue({ supabase: admin, userId: 'user-1', bizId: BIZ });
    (createSupabaseAdminClient as jest.Mock).mockReturnValue(admin);
    // The tariff has neither feature: the owner's own switch must win.
    rpc.mockImplementation(async (name: string) => {
        if (name === 'sell_visit_package') return { data: { replayed: true, package: { id: ID, client_id: ID, plan_id: ID } }, error: null };
        if (name === 'cancel_visit_package_sale') return { data: { packageId: ID, refundAmount: 1600, refundMethod: 'cash', cancelledAt: '2026-12-16T10:00:00Z' }, error: null };
        return { data: null, error: null };
    });
});

describe('a section that is off', () => {
    test.each([
        ['a sale', () => sell(), 'visit_packages', 'Раздел «Пакеты визитов» выключен. Владелец может включить его в «Настройки → Разделы».'],
        ['a new package type', () => createPlan(), 'visit_packages', undefined],
        ['new terms of a type', () => patchPlan({ price: 5000 }), 'visit_packages', undefined],
        ['a new promotion', () => createPromotion(), 'promotions', 'Раздел «Акции» выключен. Владелец может включить его в «Настройки → Разделы».'],
        ['starting a promotion', () => patchPromotion({ is_active: true }), 'promotions', undefined],
    ] as [string, () => Promise<Response>, string, string | undefined][])('%s: 409 section_off and nothing is written', async (_name, run, section, message) => {
        const response = await run();
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ ok: false, error: 'section_off', details: { section }, ...(message ? { message } : {}) });
        expect(writes).toEqual([]);
        expect(rpc.mock.calls.map(([name]) => name)).not.toContain('sell_visit_package');
    });

    test('the retry of a sale made before the switch reads its answer; a new key is refused', async () => {
        expect((await sell({ 'idempotency-key': KEY })).status).toBe(409);
        rows.client_visit_packages = { id: ID };
        expect((await sell({ 'idempotency-key': KEY })).status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('sell_visit_package', expect.objectContaining({ p_request_id: KEY }));
    });

    test('the refund of a sold package, and hiding or renaming a type, go on', async () => {
        const refund = await cancelPOST(request({ reason: 'Переезжает', request_id: KEY }), params);
        expect(refund.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('cancel_visit_package_sale', expect.objectContaining({ p_biz_id: BIZ }));
        expect((await patchPlan({ is_active: false })).status).toBe(200);
        expect((await patchPromotion({ is_active: false })).status).toBe(200);
    });

    test('switched off while the command ran: the database refuses, the answer is the same', async () => {
        rows.business_sections = [];
        rpc.mockImplementation(async (name: string) => (name === 'sell_visit_package'
            ? { data: null, error: { code: 'PT409', message: 'SECTION_OFF', details: 'visit_packages' } } : { data: null, error: null }));
        const response = await sell({ 'idempotency-key': KEY });
        expect(response.status).toBe(409);
        expect((await response.json()).error).toBe('section_off');
    });
});

test.each([['a sale', sell], ['a package type', createPlan], ['a promotion', createPromotion]])('%s for another business than the current one: 409 business_mismatch', async (_name, run) => {
    rows.business_sections = [];
    const response = await run({ 'x-kezek-biz-id': OTHER });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe('business_mismatch');
    expect(writes).toEqual([]);
});
