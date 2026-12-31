/**
 * @jest-environment node
 */
import { POST as launch } from '@/app/admin/api/billing/launch/route';
import { GET as exportCsv } from '@/app/admin/api/billing/export/route';
import { POST as confirm } from '@/app/admin/api/billing/payments/[id]/confirm/route';
import { POST as reject } from '@/app/admin/api/billing/payments/[id]/reject/route';
import { GET as getPlans, PUT as putPlans } from '@/app/admin/api/billing/plans/route';
import { POST as createPromo } from '@/app/admin/api/billing/promo-codes/route';
import { POST as refund } from '@/app/admin/api/billing/refunds/route';
import { GET as getSettings, PUT as putSettings } from '@/app/admin/api/billing/settings/route';
import { POST as setSubscription } from '@/app/admin/api/billing/subscriptions/[bizId]/set/route';
import { GET as subscriptions } from '@/app/admin/api/billing/subscriptions/route';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/adminHttpAccess', () => ({ requireCurrentSuperAdmin: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/billing/billingNotifications', () => ({ sendBillingNotice: jest.fn(async () => ({ sent: true, channels: [] })) }));

const { requireCurrentSuperAdmin } = jest.requireMock('@/lib/adminHttpAccess');
const { getServiceClient } = jest.requireMock('@/lib/supabaseService');
const { sendBillingNotice } = jest.requireMock('@/lib/billing/billingNotifications');

const PAYMENT = '22222222-2222-4222-8222-222222222222';
const BIZ = '33333333-3333-4333-8333-333333333333';

function table(result: { data: unknown; error: unknown; count?: number }) {
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'order', 'limit', 'in', 'gte', 'lt', 'lte', 'range', 'ilike']) chain[method] = jest.fn(() => chain);
    chain.maybeSingle = jest.fn(async () => result);
    chain.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
    return chain;
}

let admin: { rpc: jest.Mock; from: jest.Mock };

const post = (body: unknown, method = 'POST') => new Request('http://localhost/admin/api/billing', {
    method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

beforeEach(() => {
    jest.clearAllMocks();
    admin = { rpc: jest.fn().mockResolvedValue({ data: {}, error: null }), from: jest.fn(() => table({ data: [], error: null })) };
    getServiceClient.mockReturnValue(admin);
    requireCurrentSuperAdmin.mockResolvedValue({ ok: true, user: { id: 'admin-1' } });
});

describe('/admin/api/billing', () => {
    it('settings carry this month of weekly digests for the AI block; a database without it reads null', async () => {
        const stats = { month: '2026-12', sent: 4, failed: 1, skipped: 2, in_progress: 0, advice_written: 3, cost_micro_usd: 24_000, cap_micro_usd: 5_000_000 };
        admin.from.mockReturnValue(table({ data: { id: true, offer_version: 'v1' }, error: null }));
        admin.rpc.mockResolvedValue({ data: stats, error: null });
        const response = await getSettings();
        expect(admin.rpc).toHaveBeenCalledWith('weekly_digest_month_stats', {});
        expect(await response.json()).toMatchObject({ ok: true, data: { settings: { offer_version: 'v1' }, weekly_digest_stats: stats } });
        admin.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
        expect(await (await getSettings()).json()).toMatchObject({ ok: true, data: { weekly_digest_stats: null } });
    });

    it('settings carry what the AI has cost this month; without that answer they still open', async () => {
        const spending = { month: '2026-12-01', client_chat: 1_480_400, home_chat: 0, cabinet: 459_000, weekly_tips: 5_000, total: 1_944_400, alert_from: 10_000_000, told: 0 };
        const answers: Record<string, unknown> = { ai_spending: spending };
        admin.from.mockReturnValue(table({ data: { id: true, offer_version: 'v1' }, error: null }));
        admin.rpc.mockImplementation((name: string) => {
            const result = { data: answers[name] ?? null, error: answers[name] ? null : { code: 'PGRST202' } };
            return Object.assign(Promise.resolve(result), { abortSignal: async () => result });
        });
        expect(await (await getSettings()).json()).toMatchObject({ ok: true, data: { settings: { offer_version: 'v1' }, ai_spending: spending } });
        delete answers.ai_spending;
        expect(await (await getSettings()).json()).toMatchObject({ ok: true, data: { settings: { offer_version: 'v1' }, ai_spending: null } });
    });

    it('passes the access answer through for a non super admin and does nothing', async () => {
        requireCurrentSuperAdmin.mockResolvedValue({ ok: false, response: new Response(JSON.stringify({ ok: false, error: 'forbidden' }), { status: 403 }) });
        for (const response of [
            await subscriptions(new Request('http://localhost/admin/api/billing/subscriptions')),
            await confirm(post({}), { params: Promise.resolve({ id: PAYMENT }) }),
            await launch(post({ confirm: 'LAUNCH' })),
            await getPlans(),
        ]) expect(response.status).toBe(403);
        expect(admin.rpc).not.toHaveBeenCalled();
        expect(admin.from).not.toHaveBeenCalled();
    });

    it('confirms a payment with the admin as actor and tells the owner', async () => {
        admin.rpc.mockResolvedValue({ data: { biz_id: BIZ, number: 'KZ-2026-000001', plan_code: 'salon', period_end: '2027-01-12T00:00:00Z' }, error: null });
        const response = await confirm(post({ kkm_receipt_no: 'KKM-7' }), { params: Promise.resolve({ id: PAYMENT }) });
        expect(response.status).toBe(200);
        expect(admin.rpc).toHaveBeenCalledWith('confirm_billing_payment', { p_payment: PAYMENT, p_actor: 'admin-1', p_kkm_receipt_no: 'KKM-7' });
        expect(sendBillingNotice).toHaveBeenCalledWith(admin, expect.objectContaining({ bizId: BIZ, kind: 'payment_confirmed' }));
    });

    it('maps a payment already reviewed to 409 and sends nothing', async () => {
        admin.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'BILLING_PAYMENT_NOT_PENDING' } });
        const response = await confirm(post({}), { params: Promise.resolve({ id: PAYMENT }) });
        expect(response.status).toBe(409);
        expect((await response.json()).error).toBe('payment_not_pending');
        expect(sendBillingNotice).not.toHaveBeenCalled();
    });

    it('a rejection needs a reason', async () => {
        const response = await reject(post({ reason: '' }), { params: Promise.resolve({ id: PAYMENT }) });
        expect(response.status).toBe(400);
        expect(admin.rpc).not.toHaveBeenCalled();
    });

    it('records a refund in tyiyn', async () => {
        await refund(post({ payment_id: PAYMENT, amount_tyiyn: 99000, reason: 'within 14 days', reference: 'R-1' }));
        expect(admin.rpc).toHaveBeenCalledWith('record_billing_refund', {
            p_payment: PAYMENT, p_amount_tyiyn: 99000, p_reason: 'within 14 days', p_reference: 'R-1', p_actor: 'admin-1',
        });
        expect((await refund(post({ payment_id: PAYMENT, amount_tyiyn: 1.5, reason: 'x y z' }))).status).toBe(400);
    });

    it('a manual change needs a reason and a valid status', async () => {
        const params = { params: Promise.resolve({ bizId: BIZ }) };
        expect((await setSubscription(post({ status: 'active', plan_code: 'salon', reason: 'x' }), params)).status).toBe(400);
        expect((await setSubscription(post({ status: 'past_due', reason: 'compensation days' }), params)).status).toBe(400);
        await setSubscription(post({ status: 'active', plan_code: 'salon', billing_cycle: 'month', period_end: '2027-02-01T00:00:00+06:00', reason: 'compensation days' }), params);
        expect(admin.rpc).toHaveBeenCalledWith('admin_set_subscription', expect.objectContaining({ p_biz: BIZ, p_status: 'active', p_reason: 'compensation days', p_actor: 'admin-1' }));
    });

    it('launch requires the explicit confirmation word', async () => {
        expect((await launch(post({}))).status).toBe(400);
        admin.rpc.mockResolvedValue({ data: { already_launched: false, trials_started: 12 }, error: null });
        const response = await launch(post({ confirm: 'LAUNCH' }));
        expect(await response.json()).toMatchObject({ ok: true, data: { trials_started: 12 } });
        expect(admin.rpc).toHaveBeenCalledWith('launch_billing', { p_actor: 'admin-1' });
    });

    it('settings and plans are validated before the command', async () => {
        expect((await putSettings(post({ tax_profile: { mode: 'vat_included' } }, 'PUT'))).status).toBe(400);
        expect((await putSettings(post({ unknown: 1 }, 'PUT'))).status).toBe(400);
        await putSettings(post({ offer_version: 'v2', seller: { name: 'ИП Kelchi', inn: '01234567890123' } }, 'PUT'));
        expect(admin.rpc).toHaveBeenCalledWith('update_billing_settings', { p_patch: { offer_version: 'v2', seller: { name: 'ИП Kelchi', inn: '01234567890123' } }, p_actor: 'admin-1' });
        expect((await putPlans(post({ code: 'studio', patch: {} }, 'PUT'))).status).toBe(400);
        expect((await putPlans(post({ code: 'studio', patch: { features: ['teleport'] } }, 'PUT'))).status).toBe(400);
    });

    it('the AI plan fields and the AI prelaunch / trial settings reach the commands; bad values are 400 before them', async () => {
        const aiPlan = { assistant_monthly_quota: 150, client_assistant_monthly_quota: 0, assistant_monthly_cost_cap_micro_usd: 16_000_000, client_assistant_monthly_cost_cap_micro_usd: 0 };
        expect((await putPlans(post({ code: 'studio', patch: aiPlan }, 'PUT'))).status).toBe(200);
        expect(admin.rpc).toHaveBeenCalledWith('update_billing_plan', { p_code: 'studio', p_patch: aiPlan, p_actor: 'admin-1' });
        const aiSettings = {
            assistant_prelaunch_quota: 30, assistant_trial_quota: 40, client_assistant_prelaunch_quota: 60, client_assistant_trial_quota: 80,
            assistant_prelaunch_cost_cap_micro_usd: 6_000_000, assistant_trial_cost_cap_micro_usd: 6_500_000,
            client_assistant_prelaunch_cost_cap_micro_usd: 2_000_000, client_assistant_trial_cost_cap_micro_usd: 2_500_000,
            whatsapp_prelaunch_quota: 80, ai_alert_micro_usd: 0,
        };
        expect((await putSettings(post(aiSettings, 'PUT'))).status).toBe(200);
        expect(admin.rpc).toHaveBeenCalledWith('update_billing_settings', { p_patch: aiSettings, p_actor: 'admin-1' });
        admin.rpc.mockClear();
        for (const patch of [{ assistant_monthly_quota: -1 }, { client_assistant_monthly_quota: 1.5 }, { assistant_monthly_cost_cap_micro_usd: 100_000_000_001 }, { assistant_daily_quota: 5 }]) {
            expect((await putPlans(post({ code: 'studio', patch }, 'PUT'))).status).toBe(400);
        }
        for (const patch of [{ assistant_trial_quota: 1_000_001 }, { client_assistant_prelaunch_cost_cap_micro_usd: -1 }, { whatsapp_prelaunch_quota: 1_000_001 }, { whatsapp_prelaunch_quota: 1.5 }, { ai_alert_micro_usd: -1 }]) {
            expect((await putSettings(post(patch, 'PUT'))).status).toBe(400);
        }
        expect(admin.rpc).not.toHaveBeenCalled();
    });

    it('a promo code has exactly one discount', async () => {
        expect((await createPromo(post({ code: 'EARLY50', percent: 50, fixed_tyiyn: 100 }))).status).toBe(400);
        expect((await createPromo(post({ code: 'early', percent: 50 }))).status).toBe(400);
        await createPromo(post({ code: 'EARLY50', percent: 50, max_uses: 20 }));
        expect(admin.rpc).toHaveBeenCalledWith('create_billing_promo_code', expect.objectContaining({ p_code: 'EARLY50', p_percent: 50, p_fixed_tyiyn: null, p_max_uses: 20 }));
    });

    it('lists subscriptions with the pending payments', async () => {
        admin.from.mockImplementation((name: string) => table(name === 'billing_payments'
            ? { data: [{ id: PAYMENT, biz_id: BIZ, receipt_path: 'x.pdf' }], error: null }
            : name === 'businesses' ? { data: [{ id: BIZ, name: 'Салон' }], error: null }
                : { data: [{ biz_id: BIZ, status: 'active' }], error: null, count: 1 }));
        const response = await subscriptions(new Request('http://localhost/admin/api/billing/subscriptions?pending=1&status=active'));
        expect(await response.json()).toMatchObject({ data: {
            total: 1,
            items: [{ biz_id: BIZ, pending_payments: 1 }],
            pending_payments: [{ id: PAYMENT, business_name: 'Салон', has_receipt: true }],
        } });
        expect((await subscriptions(new Request('http://localhost/admin/api/billing/subscriptions?status=paused'))).status).toBe(400);
    });

    it('exports invoices as UTF-8 CSV with BOM, semicolons and formula-safe cells', async () => {
        admin.from.mockImplementation(() => table({ data: [{
            number: 'KZ-2026-000001', issued_at: '2026-12-12T04:00:00Z', biz_id: BIZ, buyer: { legal_name: '=HYPERLINK("x")', inn: '01234567890123', address: 'Ош; центр' },
            plan_code: 'salon', billing_cycle: 'month', period_kind: 'new', period_start: null, period_end: null, price_tyiyn: 249000, discount_tyiyn: 0,
            total_tyiyn: 249000, tax_line: { mode: 'none' }, status: 'issued', paid_at: null, esf_number: null, offer_version: 'v1', promo_code: null, void_reason: null,
        }], error: null }));
        const response = await exportCsv(new Request('http://localhost/admin/api/billing/export?kind=invoices&from=2026-12-01&to=2026-12-31'));
        expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
        expect(response.headers.get('content-disposition')).toContain('kelchi-invoices-2026-12-01-2026-12-31.csv');
        const bytes = new Uint8Array(await response.arrayBuffer());
        expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
        const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
        expect(text.charCodeAt(0)).toBe(0xfeff);
        const [header, row] = text.slice(1).trim().split('\r\n');
        expect(header.split(';')[0]).toBe('"number"');
        expect(row).toContain('"2026-12-12 10:00"');
        expect(row).toContain('"2490,00"');
        expect(row).toContain(`"'=HYPERLINK(""x"")"`);
        expect(row).toContain('"Ош; центр"');
    });

    it('refuses an export longer than 366 days', async () => {
        const response = await exportCsv(new Request('http://localhost/admin/api/billing/export?kind=payments&from=2025-01-01&to=2026-12-31'));
        expect(response.status).toBe(400);
    });
});
