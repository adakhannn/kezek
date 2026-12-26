/**
 * @jest-environment node
 */
import { POST as acceptOffer } from '@/app/api/dashboard/billing/accept-offer/route';
import { POST as setBuyer } from '@/app/api/dashboard/billing/buyer/route';
import { POST as cancelRenewal } from '@/app/api/dashboard/billing/cancel-renewal/route';
import { POST as downgrade } from '@/app/api/dashboard/billing/downgrade/route';
import { POST as setOnlineStaff } from '@/app/api/dashboard/billing/online-staff/route';
import { GET as getInvoice } from '@/app/api/dashboard/billing/invoices/[id]/route';
import { POST as reportPayment } from '@/app/api/dashboard/billing/invoices/[id]/report-payment/route';
import { POST as issueInvoice } from '@/app/api/dashboard/billing/invoices/route';
import { POST as resumeRenewal } from '@/app/api/dashboard/billing/resume-renewal/route';
import { GET as overview } from '@/app/api/dashboard/billing/route';
import { BizAccessError } from '@/lib/authDiagnostics';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/staffApplicationApprovalService', () => ({ isBusinessOwner: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    RateLimitConfigs: { normal: {}, authenticatedIngress: {} },
    checkVerifiedPrincipalRateLimit: jest.fn(async () => ({ success: true, limit: 20, remaining: 19, reset: 0 })),
    rateLimitDeniedResponse: jest.fn(() => new Response(JSON.stringify({ ok: false, error: 'rate_limit_exceeded' }), { status: 429 })),
    withRateLimit: (_req: Request, _config: unknown, handler: () => Promise<Response>) => handler(),
    getRateLimitIdentifier: (req: Request) => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown',
    getTrustedRateLimitIdentifier: () => undefined,
}));

const { getBizContextForManagers } = jest.requireMock('@/lib/authBiz');
const { getServiceClient } = jest.requireMock('@/lib/supabaseService');
const { isBusinessOwner } = jest.requireMock('@/lib/staffApplicationApprovalService');
const { checkVerifiedPrincipalRateLimit } = jest.requireMock('@/lib/rateLimit');

const INVOICE_ID = '11111111-1111-4111-8111-111111111111';

/** A table query that resolves to `result` whatever builder calls come first. */
function table(result: { data: unknown; error: unknown }) {
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'order', 'limit', 'in', 'gte', 'lt', 'lte']) chain[method] = jest.fn(() => chain);
    chain.maybeSingle = jest.fn(async () => result);
    chain.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
    return chain;
}

let admin: { rpc: jest.Mock; from: jest.Mock; storage: { from: jest.Mock } };
let storage: { upload: jest.Mock; remove: jest.Mock };

function as(role: 'owner' | 'manager' | 'super_admin') {
    getBizContextForManagers.mockResolvedValue({
        supabase: { rpc: jest.fn().mockResolvedValue({ data: role === 'super_admin', error: null }) },
        userId: 'user-1',
        bizId: 'biz-1',
    });
    isBusinessOwner.mockResolvedValue(role === 'owner');
}

const json = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    new Request(`http://localhost${url}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const read = () => new Request('http://localhost/api/dashboard/billing');
const params = { params: Promise.resolve({ id: INVOICE_ID }) };

beforeEach(() => {
    jest.clearAllMocks();
    storage = { upload: jest.fn().mockResolvedValue({ error: null }), remove: jest.fn().mockResolvedValue({ error: null }) };
    admin = { rpc: jest.fn().mockResolvedValue({ data: {}, error: null }), from: jest.fn(), storage: { from: jest.fn(() => storage) } };
    getServiceClient.mockReturnValue(admin);
});

describe('GET /api/dashboard/billing', () => {
    it('gives a manager the plan, invoices and payment instructions without owner rights', async () => {
        as('manager');
        const rows: Record<string, unknown> = {
            billing_settings: { launched_at: '2026-12-10T00:00:00Z', seller: { name: 'ИП Kelchi', inn: '1', account: '2', secret: 'x' }, tax_profile: { mode: 'none' },
                offer_version: 'v1', offer_url: '/legal/business-offer', tariff_rules_url: null, grace_days: 7, trial_days: 14, renewal_notice_days: 7 },
            billing_plans: [{ code: 'studio' }],
            billing_invoices: [{ id: INVOICE_ID, status: 'issued', number: 'KZ-2026-000001' }, { id: 'paid', status: 'paid' }],
            billing_payments: [{ id: 'p1', invoice_id: INVOICE_ID, status: 'pending', receipt_path: 'biz-1/x.pdf' }],
            billing_offer_acceptances: [{ offer_version: 'v1', accepted_at: '2026-12-11T00:00:00Z', user_id: 'owner' }],
        };
        admin.from.mockImplementation((name: string) => table({ data: rows[name], error: null }));
        admin.rpc.mockResolvedValue({ data: { launched: true, plan: { code: 'salon' } }, error: null });

        const response = await overview(read());
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(admin.rpc).toHaveBeenCalledWith('business_entitlements', { p_biz: 'biz-1' });
        expect(body.data).toMatchObject({
            launched: true, role: 'manager', can_manage: false, can_cancel_renewal: false,
            offer: { version: 'v1', accepted: true, accepted_by_me: false },
            open_invoices: [{ id: INVOICE_ID, has_pending_payment: true }],
            payments: [{ id: 'p1', has_receipt: true }],
            payment_instructions: { name: 'ИП Kelchi', inn: '1', account: '2' },
        });
        expect(body.data.payments[0].receipt_path).toBeUndefined();
        expect(body.data.payment_instructions.secret).toBeUndefined();
    });

    it('lists who takes online bookings only when there are more active masters than the plan allows', async () => {
        as('owner');
        const staff = [
            { id: 'a', full_name: 'Айбек', online_pinned: true, created_at: '2026-01-03' },
            { id: 'b', full_name: 'Бакыт', online_pinned: false, created_at: '2026-01-01' },
            { id: 'c', full_name: 'Чолпон', online_pinned: false, created_at: '2026-01-02' },
        ];
        admin.from.mockImplementation((name: string) => table({ data: name === 'staff' ? staff : name === 'billing_settings' ? { launched_at: 'x' } : [], error: null }));
        admin.rpc.mockImplementation(async (name: string) => (name === 'online_hidden_staff_ids'
            ? { data: ['c'], error: null }
            : { data: { launched: true, limits: { active_staff: 2 } }, error: null }));

        const body = await (await overview(read())).json();
        expect(admin.rpc).toHaveBeenCalledWith('online_hidden_staff_ids', { p_biz: 'biz-1' });
        expect(body.data.online_staff).toEqual({
            limit: 2,
            staff: [
                { id: 'a', full_name: 'Айбек', pinned: true, online: true },
                { id: 'b', full_name: 'Бакыт', pinned: false, online: true },
                { id: 'c', full_name: 'Чолпон', pinned: false, online: false },
            ],
        });

        admin.rpc.mockImplementation(async (name: string) => (name === 'online_hidden_staff_ids'
            ? { data: [], error: null }
            : { data: { launched: true, limits: { active_staff: 5 } }, error: null }));
        expect((await (await overview(read())).json()).data.online_staff).toBeNull();
    });

    it('passes the effective AI quotas, limits, usage and state through; the internal cost caps are read but never sent', async () => {
        as('owner');
        const tables: Record<string, ReturnType<typeof table>> = {};
        const plans = [
            { code: 'start', assistant_monthly_quota: 10, client_assistant_monthly_quota: 0, assistant_monthly_cost_cap_micro_usd: 2_000_000, client_assistant_monthly_cost_cap_micro_usd: 0 },
            { code: 'studio', assistant_monthly_quota: 100, client_assistant_monthly_quota: 200, assistant_monthly_cost_cap_micro_usd: 15_000_000, client_assistant_monthly_cost_cap_micro_usd: 4_000_000 },
            // A cap of 0 turns the feature off: the customer sees «не входит», never the quota.
            { code: 'salon', assistant_monthly_quota: 300, client_assistant_monthly_quota: 1000, assistant_monthly_cost_cap_micro_usd: 0, client_assistant_monthly_cost_cap_micro_usd: 20_000_000 },
        ];
        admin.from.mockImplementation((name: string) => {
            tables[name] = table({ data: name === 'billing_plans' ? plans : name === 'billing_settings' ? { launched_at: 'x' } : [], error: null });
            return tables[name];
        });
        const entitlements = {
            launched: true, status: 'trialing',
            limits: { active_staff: 12, branches: 3, whatsapp_monthly: 500, assistant_monthly: 50, client_assistant_monthly: 100 },
            usage: { active_staff: 2, branches: 1, whatsapp_this_month: 0, assistant_this_month: 7, client_assistant_this_month: 3 },
            ai_state: { assistant: 'cost_cap', client_assistant: 'ok' },
            ai_resets_at: '2026-12-31T18:00:00+00:00',
        };
        admin.rpc.mockImplementation(async (name: string) => ({ data: name === 'business_entitlements' ? entitlements : [], error: null }));

        // «Помощник» is on for the deployment; off, its quota and limit are left out (pricingAiQuotas.test.tsx).
        const env = process.env;
        process.env = { ...env, ASSISTANT_ENABLED: 'true', CABINET_ASSISTANT_ENABLED: 'true', ANTHROPIC_API_KEY: 'test-key-not-real' };
        const body = await (await overview(read())).json().finally(() => { process.env = env; });
        const columns = String((tables.billing_plans.select as jest.Mock).mock.calls[0][0]);
        expect(columns.split(',')).toEqual(expect.arrayContaining(['assistant_monthly_quota', 'client_assistant_monthly_quota']));
        expect(columns.split(',')).toEqual(expect.arrayContaining(['assistant_monthly_cost_cap_micro_usd', 'client_assistant_monthly_cost_cap_micro_usd']));
        expect(body.data.plans).toEqual([
            { code: 'start', assistant_monthly_quota: 10, client_assistant_monthly_quota: 0 },
            { code: 'studio', assistant_monthly_quota: 100, client_assistant_monthly_quota: 200 },
            { code: 'salon', assistant_monthly_quota: 0, client_assistant_monthly_quota: 1000 },
        ]);
        expect(body.data.entitlements.ai_state).toEqual({ assistant: 'cost_cap', client_assistant: 'ok' });
        expect(body.data.entitlements.ai_resets_at).toBe('2026-12-31T18:00:00+00:00');
        expect(body.data.entitlements.limits).toMatchObject({ assistant_monthly: 50, client_assistant_monthly: 100 });
        expect(body.data.entitlements.usage).toMatchObject({ assistant_this_month: 7, client_assistant_this_month: 3 });
        expect(JSON.stringify(body)).not.toMatch(/cost_cap_|micro_usd/);
    });

    it('answers 401 without a session and 403 to a master', async () => {
        getBizContextForManagers.mockRejectedValueOnce(new BizAccessError('NOT_AUTHENTICATED'));
        expect((await overview(read())).status).toBe(401);
        getBizContextForManagers.mockRejectedValueOnce(new BizAccessError('NO_BIZ_ACCESS' as never));
        expect((await overview(read())).status).toBe(403);
    });
});

describe('owner commands', () => {
    it('only the owner enters buyer details; managers and super admins get 403', async () => {
        for (const role of ['manager', 'super_admin'] as const) {
            as(role);
            const response = await setBuyer(json('/api/dashboard/billing/buyer', { legal_name: 'ИП Тест', inn: '01234567890123', address: 'Ош, ул. Ленина 1' }));
            expect(response.status).toBe(403);
            expect((await response.json()).error).toBe('forbidden');
        }
        expect(admin.rpc).not.toHaveBeenCalled();
    });

    it('validates the INN before the command', async () => {
        as('owner');
        const response = await setBuyer(json('/api/dashboard/billing/buyer', { legal_name: 'ИП Тест', inn: '123', address: 'Ош, ул. Ленина 1' }));
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ error: 'validation', details: { field: 'inn' } });
        expect(admin.rpc).not.toHaveBeenCalled();
    });

    it('saves the buyer through the service command', async () => {
        as('owner');
        admin.rpc.mockResolvedValue({ data: { legal_name: 'ИП Тест' }, error: null });
        const response = await setBuyer(json('/api/dashboard/billing/buyer', { legal_name: ' ИП Тест ', inn: '01234567890123', address: 'Ош, ул. Ленина 1' }));
        expect(response.status).toBe(200);
        expect(admin.rpc).toHaveBeenCalledWith('set_billing_buyer', {
            p_biz: 'biz-1', p_legal_name: 'ИП Тест', p_inn: '01234567890123', p_address: 'Ош, ул. Ленина 1', p_actor: 'user-1',
        });
        expect(checkVerifiedPrincipalRateLimit).toHaveBeenCalledWith(expect.any(Request), '/api/dashboard/billing/buyer', { userId: 'user-1', bizId: 'biz-1' }, expect.any(Object));
    });

    it('records the offer acceptance with the address and user agent', async () => {
        as('owner');
        admin.rpc.mockResolvedValue({ data: { offer_version: 'v1' }, error: null });
        await acceptOffer(json('/api/dashboard/billing/accept-offer', { offer_version: 'v1' }, { 'x-forwarded-for': '203.0.113.5, 10.0.0.1', 'user-agent': 'KezekApp/1.0' }));
        expect(admin.rpc).toHaveBeenCalledWith('accept_billing_offer', {
            p_biz: 'biz-1', p_user: 'user-1', p_offer_version: 'v1', p_ip: '203.0.113.5', p_user_agent: 'KezekApp/1.0',
        });
    });

    it('maps an outdated offer to 409 offer_outdated with the current version', async () => {
        as('owner');
        admin.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'BILLING_OFFER_VERSION_MISMATCH:v2' } });
        const response = await acceptOffer(json('/api/dashboard/billing/accept-offer', { offer_version: 'v1' }));
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ error: 'offer_outdated', details: { offer_version: 'v2' } });
    });

    it('issues an invoice and maps missing buyer details to 409', async () => {
        as('owner');
        admin.rpc.mockResolvedValueOnce({ data: { id: INVOICE_ID, number: 'KZ-2026-000001' }, error: null });
        const ok = await issueInvoice(json('/api/dashboard/billing/invoices', { plan_code: 'salon', billing_cycle: 'year' }));
        expect(ok.status).toBe(200);
        expect(await ok.json()).toMatchObject({ data: { invoice: { number: 'KZ-2026-000001' } } });
        expect(admin.rpc).toHaveBeenCalledWith('issue_billing_invoice', {
            p_biz: 'biz-1', p_plan: 'salon', p_cycle: 'year', p_kind: null, p_actor: 'user-1', p_promo: null,
        });

        admin.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'BILLING_BUYER_MISSING' } });
        const missing = await issueInvoice(json('/api/dashboard/billing/invoices', { plan_code: 'salon', billing_cycle: 'month' }));
        expect(missing.status).toBe(409);
        expect((await missing.json()).error).toBe('buyer_missing');
    });

    it('refuses an unknown cycle and extra fields', async () => {
        as('owner');
        expect((await issueInvoice(json('/api/dashboard/billing/invoices', { plan_code: 'salon', billing_cycle: 'week' }))).status).toBe(400);
        expect((await issueInvoice(json('/api/dashboard/billing/invoices', { plan_code: 'salon', billing_cycle: 'month', promo_code: 'X' }))).status).toBe(400);
        expect(admin.rpc).not.toHaveBeenCalled();
    });

    it('only the owner picks who keeps online booking; over the limit is 409', async () => {
        const ids = ['22222222-2222-4222-8222-222222222222'];
        as('manager');
        expect((await setOnlineStaff(json('/api/dashboard/billing/online-staff', { staff_ids: ids }))).status).toBe(403);
        as('owner');
        expect((await setOnlineStaff(json('/api/dashboard/billing/online-staff', { staff_ids: ['x'] }))).status).toBe(400);
        admin.rpc.mockResolvedValueOnce({ data: { hidden: [] }, error: null });
        expect((await setOnlineStaff(json('/api/dashboard/billing/online-staff', { staff_ids: ids }))).status).toBe(200);
        expect(admin.rpc).toHaveBeenCalledWith('set_online_staff', { p_biz: 'biz-1', p_staff_ids: ids, p_actor: 'user-1' });
        admin.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'BILLING_ONLINE_STAFF_OVER_LIMIT:2' } });
        const refused = await setOnlineStaff(json('/api/dashboard/billing/online-staff', { staff_ids: ids }));
        expect(refused.status).toBe(409);
        expect(await refused.json()).toMatchObject({ error: 'online_staff_over_limit', details: { limit: 2 } });
    });

    it('downgrade is owner-only and passes null to clear', async () => {
        as('manager');
        expect((await downgrade(json('/api/dashboard/billing/downgrade', { plan_code: 'studio' }))).status).toBe(403);
        as('owner');
        await downgrade(json('/api/dashboard/billing/downgrade', { plan_code: null }));
        expect(admin.rpc).toHaveBeenCalledWith('set_billing_pending_downgrade', { p_biz: 'biz-1', p_plan: null, p_actor: 'user-1' });
    });

    it('the owner and a super admin cancel and resume the renewal; a manager cannot', async () => {
        as('manager');
        expect((await cancelRenewal(json('/api/dashboard/billing/cancel-renewal', {}))).status).toBe(403);
        as('super_admin');
        expect((await cancelRenewal(json('/api/dashboard/billing/cancel-renewal', {}))).status).toBe(200);
        as('owner');
        expect((await resumeRenewal(json('/api/dashboard/billing/resume-renewal', {}))).status).toBe(200);
        expect(admin.rpc.mock.calls.map(call => call[1].p_cancel)).toEqual([true, false]);
    });

    it('answers 429 when the principal budget is spent', async () => {
        as('owner');
        checkVerifiedPrincipalRateLimit.mockResolvedValueOnce({ success: false });
        expect((await downgrade(json('/api/dashboard/billing/downgrade', { plan_code: null }))).status).toBe(429);
    });
});

describe('X-Kezek-Biz-Id: the page was opened for another business (B-018)', () => {
    const CURRENT = '22222222-2222-4222-8222-222222222222';
    const OPENED = '33333333-3333-4333-8333-333333333333';
    const COMMANDS: [string, (req: Request) => Promise<Response>, unknown, string][] = [
        ['buyer', setBuyer, { legal_name: 'ИП Асанова', inn: '12345678901234', address: 'Ош, Ленина 1' }, 'set_billing_buyer'],
        ['accept-offer', acceptOffer, { offer_version: 'v1' }, 'accept_billing_offer'],
        ['invoices', issueInvoice, { plan_code: 'studio', billing_cycle: 'month' }, 'issue_billing_invoice'],
        ['downgrade', downgrade, { plan_code: 'studio' }, 'set_billing_pending_downgrade'],
        ['cancel-renewal', cancelRenewal, {}, 'set_billing_cancel_at_period_end'],
        ['resume-renewal', resumeRenewal, {}, 'set_billing_cancel_at_period_end'],
    ];
    const send = (path: string, run: (req: Request) => Promise<Response>, body: unknown, biz?: string) =>
        run(json(`/api/dashboard/billing/${path}`, body, biz ? { 'x-kezek-biz-id': biz } : {}));
    const current = (role: 'owner' | 'manager') => {
        as(role);
        getBizContextForManagers.mockResolvedValue({ supabase: { rpc: jest.fn().mockResolvedValue({ data: false, error: null }) }, userId: 'user-1', bizId: CURRENT });
    };

    it.each(COMMANDS)('%s: 409, nothing written and no attempt spent, even for a person who is not the owner there', async (path, run, body) => {
        for (const role of ['owner', 'manager'] as const) {
            current(role);
            const response = await send(path, run, body, OPENED);
            expect(response.status).toBe(409);
            expect(await response.json()).toMatchObject({ error: 'business_mismatch', message: 'Открыт другой бизнес. Обновите экран и повторите.' });
        }
        expect(admin.rpc).not.toHaveBeenCalled();
        expect(admin.from).not.toHaveBeenCalled();
        expect(checkVerifiedPrincipalRateLimit).not.toHaveBeenCalled();
    });

    it.each(COMMANDS)('%s: the same command with the right header and without one (the app), repeats included', async (path, run, body, rpc) => {
        current('owner');
        const seen: unknown[] = [];
        for (const biz of [CURRENT, undefined, CURRENT]) {
            admin.rpc.mockClear();
            expect((await send(path, run, body, biz)).status).toBe(200);
            const call = admin.rpc.mock.calls.find(([name]) => name === rpc);
            expect(call?.[1]).toMatchObject({ p_biz: CURRENT });
            seen.push(admin.rpc.mock.calls);
        }
        expect(seen[1]).toEqual(seen[0]);
        expect(seen[2]).toEqual(seen[0]);
    });

    it('the overview of another business is not given to the page', async () => {
        current('owner');
        const response = await overview(new Request('http://localhost/api/dashboard/billing', { headers: { 'x-kezek-biz-id': OPENED } }));
        expect(response.status).toBe(409);
        expect(admin.rpc).not.toHaveBeenCalled();
    });
});

describe('POST /api/dashboard/billing/invoices/[id]/report-payment', () => {
    it('a manager reports a bank transfer with JSON', async () => {
        as('manager');
        admin.rpc.mockResolvedValue({ data: { id: 'pay-1', invoice_id: INVOICE_ID, status: 'pending', receipt_path: null }, error: null });
        const response = await reportPayment(json(`/api/dashboard/billing/invoices/${INVOICE_ID}/report-payment`, {
            method: 'bank_transfer', paid_on: '2026-12-12', bank_reference: 'REF-1',
        }), params);
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ data: { payment: { id: 'pay-1', has_receipt: false } } });
        expect(admin.rpc).toHaveBeenCalledWith('report_billing_payment', expect.objectContaining({
            p_invoice: INVOICE_ID, p_biz: 'biz-1', p_method: 'bank_transfer', p_paid_on: '2026-12-12', p_bank_reference: 'REF-1', p_receipt_path: null,
        }));
    });

    it('uploads a PDF receipt to the private bucket and removes it when the command is refused', async () => {
        as('owner');
        admin.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'BILLING_INVOICE_NOT_OPEN' } });
        const form = new FormData();
        form.append('method', 'qr');
        form.append('paid_on', '2026-12-12');
        form.append('receipt', new File([new TextEncoder().encode('%PDF-1.7 synthetic')], 'r.pdf', { type: 'application/pdf' }));
        const response = await reportPayment(new Request(`http://localhost/api/dashboard/billing/invoices/${INVOICE_ID}/report-payment`, { method: 'POST', body: form }), params);
        expect(response.status).toBe(409);
        expect(admin.storage.from).toHaveBeenCalledWith('billing-receipts');
        const path = storage.upload.mock.calls[0][0] as string;
        expect(path).toMatch(new RegExp(`^biz-1/${INVOICE_ID}/\\d+-[0-9a-f]{8}\\.pdf$`));
        expect(storage.upload.mock.calls[0][2]).toMatchObject({ contentType: 'application/pdf', upsert: false });
        expect(storage.remove).toHaveBeenCalledWith([path]);
    });

    it('refuses a receipt that is not an image or PDF', async () => {
        as('owner');
        const form = new FormData();
        form.append('method', 'qr');
        form.append('paid_on', '2026-12-12');
        form.append('receipt', new File([new TextEncoder().encode('<svg/>')], 'r.png', { type: 'image/png' }));
        const response = await reportPayment(new Request(`http://localhost/api/dashboard/billing/invoices/${INVOICE_ID}/report-payment`, { method: 'POST', body: form }), params);
        expect(response.status).toBe(400);
        expect(storage.upload).not.toHaveBeenCalled();
        expect(admin.rpc).not.toHaveBeenCalled();
    });

    it('refuses a card payment report and a malformed invoice id', async () => {
        as('owner');
        expect((await reportPayment(json(`/api/dashboard/billing/invoices/${INVOICE_ID}/report-payment`, { method: 'card', paid_on: '2026-12-12' }), params)).status).toBe(400);
        const bad = await reportPayment(json('/api/dashboard/billing/invoices/x/report-payment', { method: 'qr', paid_on: '2026-12-12' }), { params: Promise.resolve({ id: 'x' }) });
        expect(bad.status).toBe(400);
        expect(admin.rpc).not.toHaveBeenCalled();
    });
});

describe('GET /api/dashboard/billing/invoices/[id]', () => {
    it('returns the invoice of the current business only', async () => {
        as('manager');
        admin.from.mockImplementation((name: string) => table(name === 'billing_invoices'
            ? { data: { id: INVOICE_ID, plan_code: 'salon', status: 'issued', seller: { name: 'ИП Kelchi' }, issued_by: 'admin' }, error: null }
            : name === 'billing_plans' ? { data: { code: 'salon', name_ru: 'Салон' }, error: null } : { data: [], error: null }));
        const response = await getInvoice(new Request('http://localhost'), params);
        const body = await response.json();
        expect(response.status).toBe(200);
        expect(body.data).toMatchObject({ invoice: { id: INVOICE_ID }, plan: { name_ru: 'Салон' }, payment_instructions: { name: 'ИП Kelchi' } });
        expect(body.data.invoice.issued_by).toBeUndefined();

        admin.from.mockImplementation(() => table({ data: null, error: null }));
        expect((await getInvoice(new Request('http://localhost'), params)).status).toBe(404);
    });
});
