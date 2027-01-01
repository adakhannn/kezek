import { z } from 'zod';

import { serverBillingRu } from '@/app/_components/i18n/dictionaries/serverBilling.ru';
import { readAiSpending } from '@/lib/aiSpending';
import { billingFailure, type BillingFailure } from '@/lib/billing/billingErrors';
import { sendBillingNotice } from '@/lib/billing/billingNotifications';
import { toCsv, type CsvValue } from '@/lib/csv';
import { logWarn } from '@/lib/log';
import { nullableArg, type DbClient } from '@/lib/supabaseTypes';

/**
 * Super admin side of tariffs (TARIFFS §7, §9): subscriptions, payment decisions, refunds, manual
 * changes, promo codes, catalog, seller details and tax profile, launch and the accountant export.
 * The HTTP layer checks the super admin first; every write is a service-role SQL command that also
 * writes billing_events with the actor.
 */

type Admin = Pick<DbClient, 'from' | 'rpc' | 'storage' | 'auth'>;
type Result<T> = { ok: true; data: T } | BillingFailure;

const M = serverBillingRu;
const RECEIPTS_BUCKET = 'billing-receipts';
const loadFailed = (scope: string, error: unknown): BillingFailure => billingFailure(scope, error, M['server.billing.loadFailed']);

const SUBSCRIPTION_STATUSES = ['trialing', 'active', 'past_due', 'free'] as const;

export const subscriptionsQuerySchema = z.object({
    status: z.enum(SUBSCRIPTION_STATUSES).optional(),
    pending: z.enum(['1', 'true']).optional(),
    q: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
});

/** GET /admin/api/billing/subscriptions: subscriptions (filters) and every payment waiting for a decision. */
export async function listBillingSubscriptions(admin: Admin, query: z.infer<typeof subscriptionsQuerySchema>): Promise<Result<unknown>> {
    const pendingResult = await admin.from('billing_payments')
        .select('id,biz_id,invoice_id,method,amount_tyiyn,paid_on,bank_reference,payer_name,reported_at,receipt_path,billing_invoices(number,plan_code,billing_cycle,period_kind,total_tyiyn)')
        .eq('status', 'pending').order('reported_at').limit(200);
    if (pendingResult.error) return loadFailed('AdminBillingSubscriptions', pendingResult.error);
    const pending = pendingResult.data ?? [];
    const pendingBiz = [...new Set(pending.map(row => row.biz_id))];

    let request = admin.from('business_subscriptions')
        .select('biz_id,plan_code,status,billing_cycle,trial_ends_at,current_period_start,current_period_end,grace_ends_at,pending_plan_code,cancel_at_period_end,promo_code,updated_at,businesses!inner(name,slug,owner_id,is_approved)', { count: 'exact' })
        .order('updated_at', { ascending: false })
        .range(query.offset, query.offset + query.limit - 1);
    if (query.status) request = request.eq('status', query.status);
    if (query.pending) request = request.in('biz_id', pendingBiz.length ? pendingBiz : ['00000000-0000-0000-0000-000000000000']);
    if (query.q) request = request.ilike('businesses.name', `%${query.q.replace(/[%_\\]/g, '\\$&')}%`);
    const { data, error, count } = await request;
    if (error) return loadFailed('AdminBillingSubscriptions', error);

    const names = new Map<string, string>();
    if (pendingBiz.length) {
        const { data: businesses, error: bizError } = await admin.from('businesses').select('id,name').in('id', pendingBiz);
        if (bizError) return loadFailed('AdminBillingSubscriptions', bizError);
        for (const row of businesses ?? []) names.set(row.id, row.name);
    }
    const pendingCount = new Map<string, number>();
    for (const row of pending) pendingCount.set(row.biz_id, (pendingCount.get(row.biz_id) ?? 0) + 1);
    return {
        ok: true,
        data: {
            items: (data ?? []).map(row => ({ ...row, pending_payments: pendingCount.get(row.biz_id) ?? 0 })),
            total: count ?? 0,
            pending_payments: pending.map(({ receipt_path: receiptPath, ...row }) => ({
                ...row, business_name: names.get(row.biz_id) ?? null, has_receipt: Boolean(receiptPath),
            })),
        },
    };
}

/** GET /admin/api/billing/businesses/[bizId]: everything about one business, receipts as 10-minute signed URLs. */
/**
 * client_assistant_channel_usage → {web, whatsapp, telegram} message counts of this month, or null when the answer is not
 * that. A database without 20261231150000 sends no telegram: 0.
 */
export function clientAssistantChannelsOf(data: unknown): { web: number; whatsapp: number; telegram: number } | null {
    const row = data && typeof data === 'object' && !Array.isArray(data) ? data as { web?: unknown; whatsapp?: unknown; telegram?: unknown } : null;
    const counts = { web: row?.web, whatsapp: row?.whatsapp, telegram: row?.telegram ?? 0 };
    return Object.values(counts).every(Number.isInteger) ? counts as { web: number; whatsapp: number; telegram: number } : null;
}

export async function loadBusinessBilling(admin: Admin, bizId: string): Promise<Result<unknown>> {
    const [business, entitlements, invoices, payments, refunds, events, acceptances] = await Promise.all([
        admin.from('businesses').select('id,name,slug,owner_id,tz,branch_limit,is_approved').eq('id', bizId).maybeSingle(),
        admin.rpc('business_entitlements', { p_biz: bizId }),
        admin.from('billing_invoices').select('*').eq('biz_id', bizId).order('issued_at', { ascending: false }).limit(100),
        admin.from('billing_payments').select('*').eq('biz_id', bizId).order('reported_at', { ascending: false }).limit(100),
        admin.from('billing_refunds').select('*').eq('biz_id', bizId).order('created_at', { ascending: false }).limit(100),
        admin.from('billing_events').select('id,actor,kind,payload,at').eq('biz_id', bizId).order('at', { ascending: false }).limit(100),
        admin.from('billing_offer_acceptances').select('*').eq('biz_id', bizId).order('accepted_at', { ascending: false }).limit(20),
    ]);
    const failed = [business, entitlements, invoices, payments, refunds, events, acceptances].find(result => result.error);
    if (failed?.error) return loadFailed('AdminBillingBusiness', failed.error);
    if (!business.data) return { ok: false, status: 404, error: 'not_found', message: M['server.billing.businessNotFound'] };

    // The month's client chat messages by channel (site, WhatsApp, Telegram); null on a database without 20261231130000.
    const channels = await admin.rpc('client_assistant_channel_usage', { p_biz: bizId });
    const clientAssistantChannels = channels.error ? null : clientAssistantChannelsOf(channels.data);

    const paths = (payments.data ?? []).map(row => row.receipt_path).filter((value): value is string => Boolean(value));
    const urls = new Map<string, string>();
    if (paths.length) {
        const { data: signed, error } = await admin.storage.from(RECEIPTS_BUCKET).createSignedUrls(paths, 600);
        if (error) logWarn('AdminBillingBusiness', 'Receipt links could not be signed', { bizId, error });
        for (const item of signed ?? []) if (item.path && item.signedUrl) urls.set(item.path, item.signedUrl);
    }
    return {
        ok: true,
        data: {
            business: business.data,
            entitlements: entitlements.data,
            invoices: invoices.data ?? [],
            payments: (payments.data ?? []).map(row => ({ ...row, receipt_url: row.receipt_path ? urls.get(row.receipt_path) ?? null : null })),
            refunds: refunds.data ?? [],
            events: events.data ?? [],
            acceptances: acceptances.data ?? [],
            client_assistant_channels: clientAssistantChannels,
        },
    };
}

export const confirmSchema = z.object({ kkm_receipt_no: z.string().trim().max(64).optional().nullable() }).strict();

export async function confirmBillingPayment(admin: Admin, paymentId: string, actor: string, kkm: string | null): Promise<Result<unknown>> {
    const { data, error } = await admin.rpc('confirm_billing_payment', { p_payment: paymentId, p_actor: actor, p_kkm_receipt_no: nullableArg(kkm) });
    if (error) return billingFailure('AdminBillingConfirm', error);
    const result = data as { biz_id: string; number: string; plan_code: string; period_end: string };
    await sendBillingNotice(admin, { bizId: result.biz_id, kind: 'payment_confirmed', payload: result });
    return { ok: true, data };
}

export const rejectSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

export async function rejectBillingPayment(admin: Admin, paymentId: string, actor: string, reason: string): Promise<Result<unknown>> {
    const { data, error } = await admin.rpc('reject_billing_payment', { p_payment: paymentId, p_actor: actor, p_reason: reason });
    if (error) return billingFailure('AdminBillingReject', error);
    const payment = data as { biz_id: string; invoice_id: string };
    const { data: invoice } = await admin.from('billing_invoices').select('number').eq('id', payment.invoice_id).maybeSingle();
    await sendBillingNotice(admin, { bizId: payment.biz_id, kind: 'payment_rejected', payload: { number: invoice?.number ?? '', reason } });
    return { ok: true, data };
}

export const refundSchema = z.object({
    payment_id: z.string().uuid(),
    amount_tyiyn: z.number().int().positive().max(1_000_000_000),
    reason: z.string().trim().min(3).max(500),
    reference: z.string().trim().max(100).optional().nullable(),
}).strict();

export async function recordBillingRefund(admin: Admin, body: z.infer<typeof refundSchema>, actor: string): Promise<Result<unknown>> {
    const { data, error } = await admin.rpc('record_billing_refund', {
        p_payment: body.payment_id, p_amount_tyiyn: body.amount_tyiyn, p_reason: body.reason,
        p_reference: nullableArg(body.reference || null), p_actor: actor,
    });
    if (error) return billingFailure('AdminBillingRefund', error);
    return { ok: true, data };
}

export const setSubscriptionSchema = z.object({
    status: z.enum(['free', 'trialing', 'active']),
    plan_code: z.string().trim().regex(/^[a-z][a-z0-9_]{1,30}$/).optional().nullable(),
    billing_cycle: z.enum(['month', 'year']).optional().nullable(),
    period_end: z.string().datetime({ offset: true }).optional().nullable(),
    reason: z.string().trim().min(5).max(500),
}).strict();

export async function setBillingSubscription(admin: Admin, bizId: string, body: z.infer<typeof setSubscriptionSchema>, actor: string): Promise<Result<unknown>> {
    const { data, error } = await admin.rpc('admin_set_subscription', {
        p_biz: bizId,
        p_plan: nullableArg(body.plan_code ?? null),
        p_status: body.status,
        p_cycle: nullableArg(body.billing_cycle ?? null),
        p_period_end: nullableArg(body.period_end ?? null),
        p_reason: body.reason,
        p_actor: actor,
    });
    if (error) return billingFailure('AdminBillingSetSubscription', error);
    return { ok: true, data: { entitlements: data } };
}

export const promoAttachSchema = z.object({ code: z.string().trim().regex(/^[A-Z0-9_-]{3,32}$/).nullable() }).strict();

export async function setBillingPromo(admin: Admin, bizId: string, code: string | null, actor: string): Promise<Result<unknown>> {
    const { data, error } = await admin.rpc('set_billing_promo', { p_biz: bizId, p_code: nullableArg(code), p_actor: actor });
    if (error) return billingFailure('AdminBillingPromo', error);
    return { ok: true, data: { entitlements: data } };
}

export const adminInvoiceSchema = z.object({
    biz_id: z.string().uuid(),
    plan_code: z.string().trim().regex(/^[a-z][a-z0-9_]{1,30}$/),
    billing_cycle: z.enum(['month', 'year']),
    promo_code: z.string().trim().regex(/^[A-Z0-9_-]{3,32}$/).optional().nullable(),
}).strict();

/** A super admin issues an invoice for a business, optionally with a promo code (TARIFFS §5). */
export async function adminIssueBillingInvoice(admin: Admin, body: z.infer<typeof adminInvoiceSchema>, actor: string): Promise<Result<unknown>> {
    const { data, error } = await admin.rpc('issue_billing_invoice', {
        p_biz: body.biz_id, p_plan: body.plan_code, p_cycle: body.billing_cycle,
        p_kind: nullableArg<string>(null), p_actor: actor, p_promo: nullableArg(body.promo_code ?? null),
    });
    if (error) return billingFailure('AdminBillingInvoice', error);
    return { ok: true, data: { invoice: data } };
}

export const voidSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
export const esfSchema = z.object({ esf_number: z.string().trim().min(1).max(64) }).strict();

export async function voidBillingInvoice(admin: Admin, invoiceId: string, reason: string, actor: string): Promise<Result<unknown>> {
    const { data, error } = await admin.rpc('void_billing_invoice', { p_invoice: invoiceId, p_reason: reason, p_actor: actor });
    if (error) return billingFailure('AdminBillingVoid', error);
    return { ok: true, data: { invoice: data } };
}

export async function setBillingInvoiceEsf(admin: Admin, invoiceId: string, esf: string, actor: string): Promise<Result<unknown>> {
    const { data, error } = await admin.rpc('set_billing_invoice_esf', { p_invoice: invoiceId, p_esf_number: esf, p_actor: actor });
    if (error) return billingFailure('AdminBillingEsf', error);
    return { ok: true, data: { invoice: data } };
}

/** This UTC month of the weekly digests (docs/digest/WEEKLY_DIGEST.md) for the AI block; null when not available. */
async function weeklyDigestMonthStats(admin: Admin): Promise<unknown> {
    try {
        const { data, error } = await admin.rpc('weekly_digest_month_stats', {});
        return error ? null : data ?? null;
    } catch {
        return null;
    }
}

export async function loadBillingSettings(admin: Admin): Promise<Result<unknown>> {
    const [{ data, error }, weeklyDigestStats, aiSpending] = await Promise.all([
        admin.from('billing_settings').select('*').eq('id', true).maybeSingle(),
        weeklyDigestMonthStats(admin),
        readAiSpending(admin).catch(() => null),
    ]);
    if (error) return loadFailed('AdminBillingSettings', error);
    return { ok: true, data: { settings: data, weekly_digest_stats: weeklyDigestStats, ai_spending: aiSpending } };
}

const sellerSchema = z.object({
    name: z.string().trim().max(300).optional(),
    inn: z.string().trim().max(20).optional(),
    address: z.string().trim().max(500).optional(),
    bank_name: z.string().trim().max(200).optional(),
    bik: z.string().trim().max(20).optional(),
    account: z.string().trim().max(40).optional(),
    qr_payload: z.string().trim().max(2000).optional(),
    qr_image_url: z.string().trim().url().max(500).optional(),
    phone: z.string().trim().max(40).optional(),
    email: z.string().trim().email().max(254).optional(),
}).strict();

/** The bounds of the AI quota and cost-cap columns (their check constraints). */
const aiQuota = z.number().int().min(0).max(1_000_000);
const aiCostCap = z.number().int().min(0).max(100_000_000_000);

export const settingsPatchSchema = z.object({
    seller: sellerSchema.optional(),
    tax_profile: z.object({
        mode: z.enum(['none', 'vat_included']),
        vat_percent: z.number().min(0).max(99).optional(),
        sales_tax_percent: z.number().min(0).max(99).optional(),
        effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }).strict().optional(),
    offer_version: z.string().regex(/^[A-Za-z0-9._-]{1,40}$/).optional(),
    offer_url: z.string().trim().max(500).nullable().optional(),
    tariff_rules_url: z.string().trim().max(500).nullable().optional(),
    grace_days: z.number().int().min(0).max(60).optional(),
    trial_days: z.number().int().min(0).max(365).optional(),
    launch_trial_days: z.number().int().min(0).max(365).optional(),
    renewal_notice_days: z.number().int().min(1).max(60).optional(),
    // WhatsApp messages of a business a month before launch: Kelchi pays for each (20261231920000).
    whatsapp_prelaunch_quota: aiQuota.optional(),
    // AI quotas before launch and the trial bound (questions / client messages a month) and their internal cost caps
    // in micro-USD (20261230090000, 20261231100000; editable since 20261231110000).
    assistant_prelaunch_quota: aiQuota.optional(),
    assistant_trial_quota: aiQuota.optional(),
    assistant_prelaunch_cost_cap_micro_usd: aiCostCap.optional(),
    assistant_trial_cost_cap_micro_usd: aiCostCap.optional(),
    client_assistant_prelaunch_quota: aiQuota.optional(),
    client_assistant_trial_quota: aiQuota.optional(),
    client_assistant_prelaunch_cost_cap_micro_usd: aiCostCap.optional(),
    client_assistant_trial_cost_cap_micro_usd: aiCostCap.optional(),
    // The weekly digest advice, whole platform, a calendar month (20261231120000).
    weekly_digest_monthly_cost_cap_micro_usd: aiCostCap.optional(),
    // Not a cap: the super administrators are told when the AI of the whole platform has cost this much in a month (20261231920000, lib/aiSpending.ts).
    ai_alert_micro_usd: aiCostCap.optional(),
    // «Запись через WhatsApp» on the whole platform: the kill switch (20261231130000, docs/assistant/WHATSAPP_ASSISTANT.md).
    whatsapp_assistant_enabled: z.boolean().optional(),
    // The same for «Запись через Telegram» (20261231150000, docs/assistant/TELEGRAM_ASSISTANT.md).
    telegram_assistant_enabled: z.boolean().optional(),
}).strict();

export async function updateBillingSettings(admin: Admin, patch: z.infer<typeof settingsPatchSchema>, actor: string): Promise<Result<unknown>> {
    const { data, error } = await admin.rpc('update_billing_settings', { p_patch: patch, p_actor: actor });
    if (error) return billingFailure('AdminBillingSettings', error);
    return { ok: true, data: { settings: data } };
}

export async function listBillingPlans(admin: Admin): Promise<Result<unknown>> {
    const { data, error } = await admin.from('billing_plans').select('*').order('sort');
    if (error) return loadFailed('AdminBillingPlans', error);
    return { ok: true, data: { plans: data ?? [] } };
}

const FEATURES = ['finance', 'promotions', 'analytics_full', 'visit_packages', 'gift_certificates', 'branch_analytics', 'priority_support'] as const;

export const planPatchSchema = z.object({
    code: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
    patch: z.object({
        name_ru: z.string().trim().min(1).max(60).optional(),
        name_ky: z.string().trim().min(1).max(60).optional(),
        name_en: z.string().trim().min(1).max(60).optional(),
        price_month_som: z.number().int().min(0).max(10_000_000).optional(),
        price_year_som: z.number().int().min(0).max(100_000_000).optional(),
        max_active_staff: z.number().int().min(1).nullable().optional(),
        max_branches: z.number().int().min(1).max(1000).optional(),
        whatsapp_monthly_quota: z.number().int().min(0).max(1_000_000).optional(),
        assistant_monthly_quota: aiQuota.optional(),
        assistant_monthly_cost_cap_micro_usd: aiCostCap.optional(),
        client_assistant_monthly_quota: aiQuota.optional(),
        client_assistant_monthly_cost_cap_micro_usd: aiCostCap.optional(),
        features: z.array(z.enum(FEATURES)).max(FEATURES.length).optional(),
        is_public: z.boolean().optional(),
        sort: z.number().int().min(0).max(10000).optional(),
    }).strict().refine(patch => Object.keys(patch).length > 0),
}).strict();

export async function updateBillingPlan(admin: Admin, body: z.infer<typeof planPatchSchema>, actor: string): Promise<Result<unknown>> {
    const { data, error } = await admin.rpc('update_billing_plan', { p_code: body.code, p_patch: body.patch, p_actor: actor });
    if (error) return billingFailure('AdminBillingPlan', error);
    return { ok: true, data: { plan: data } };
}

export async function listBillingPromoCodes(admin: Admin): Promise<Result<unknown>> {
    const { data, error } = await admin.from('billing_promo_codes').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) return loadFailed('AdminBillingPromoCodes', error);
    return { ok: true, data: { promo_codes: data ?? [] } };
}

export const promoCreateSchema = z.object({
    code: z.string().trim().regex(/^[A-Z0-9_-]{3,32}$/),
    percent: z.number().int().min(1).max(99).optional().nullable(),
    fixed_tyiyn: z.number().int().positive().max(1_000_000_000).optional().nullable(),
    valid_until: z.string().datetime({ offset: true }).optional().nullable(),
    max_uses: z.number().int().min(1).max(1_000_000).optional().nullable(),
    description: z.string().trim().max(300).optional().nullable(),
}).strict().refine(body => (body.percent == null) !== (body.fixed_tyiyn == null), { path: ['percent'] });

export async function createBillingPromoCode(admin: Admin, body: z.infer<typeof promoCreateSchema>, actor: string): Promise<Result<unknown>> {
    const { data, error } = await admin.rpc('create_billing_promo_code', {
        p_code: body.code,
        p_percent: nullableArg(body.percent ?? null),
        p_fixed_tyiyn: nullableArg(body.fixed_tyiyn ?? null),
        p_valid_until: nullableArg(body.valid_until ?? null),
        p_max_uses: nullableArg(body.max_uses ?? null),
        p_description: nullableArg(body.description ?? null),
        p_actor: actor,
    });
    if (error) return billingFailure('AdminBillingPromoCreate', error);
    return { ok: true, data: { promo_code: data } };
}

export const launchSchema = z.object({ confirm: z.literal('LAUNCH') }).strict();

export async function launchBilling(admin: Admin, actor: string): Promise<Result<unknown>> {
    const { data, error } = await admin.rpc('launch_billing', { p_actor: actor });
    if (error) return billingFailure('AdminBillingLaunch', error);
    return { ok: true, data };
}

export const exportQuerySchema = z.object({
    kind: z.enum(['invoices', 'payments']),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).refine(q => {
    const days = (Date.parse(`${q.to}T00:00:00Z`) - Date.parse(`${q.from}T00:00:00Z`)) / 86_400_000;
    return Number.isFinite(days) && days >= 0 && days <= 366;
}, { path: ['from'] });

/** Money for the accountant: som with a decimal comma (Excel with ru/ky settings and ';' columns). */
const som = (tyiyn: unknown) => (typeof tyiyn === 'number' ? (tyiyn / 100).toFixed(2).replace('.', ',') : '');
/** A timestamp as the Bishkek wall-clock time (the seller's books). */
const bishkek = (value: unknown) => {
    if (typeof value !== 'string' || !value) return '';
    return new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Bishkek', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).format(new Date(value));
};
const text = (value: unknown, key: string) => (value && typeof value === 'object' ? String((value as Record<string, unknown>)[key] ?? '') : '');

/** The Content-Type of the accountant export. */
export const BILLING_CSV_CONTENT_TYPE = 'text/csv; charset=utf-8';

/** UTF-8 with BOM (Excel detects the encoding), ';' columns, CRLF rows. */
function csv(rows: CsvValue[][]): string {
    return '\uFEFF' + toCsv(rows, ';').replace(/\n/g, '\r\n') + '\r\n';
}

/** Bishkek day bounds of [from, to] as UTC instants. */
const dayStart = (date: string) => new Date(Date.parse(`${date}T00:00:00+06:00`)).toISOString();
const dayAfter = (date: string) => new Date(Date.parse(`${date}T00:00:00+06:00`) + 86_400_000).toISOString();

/**
 * GET /admin/api/billing/export: CSV (UTF-8 with BOM, ';') of invoices issued, or payments paid
 * (bank statement date), in [from, to] (Bishkek days). At most 366 days and 10 000 rows.
 */
export async function exportBilling(admin: Admin, query: z.infer<typeof exportQuerySchema>): Promise<Result<{ filename: string; body: string }>> {
    if (query.kind === 'invoices') {
        const { data, error } = await admin.from('billing_invoices').select('*')
            .gte('issued_at', dayStart(query.from)).lt('issued_at', dayAfter(query.to)).order('number').limit(10000);
        if (error) return loadFailed('AdminBillingExport', error);
        const header = ['number', 'issued_at', 'biz_id', 'buyer_name', 'buyer_inn', 'buyer_address', 'plan', 'cycle', 'kind', 'period_start',
            'period_end', 'price_som', 'discount_som', 'total_som', 'tax_mode', 'vat_som', 'sales_tax_som', 'status', 'paid_at', 'esf_number',
            'offer_version', 'promo_code', 'void_reason'];
        const rows = (data ?? []).map(row => [
            row.number, bishkek(row.issued_at), row.biz_id, text(row.buyer, 'legal_name'), text(row.buyer, 'inn'), text(row.buyer, 'address'),
            row.plan_code, row.billing_cycle, row.period_kind, bishkek(row.period_start), bishkek(row.period_end),
            som(row.price_tyiyn), som(row.discount_tyiyn), som(row.total_tyiyn), text(row.tax_line, 'mode'),
            som((row.tax_line as Record<string, unknown> | null)?.vat_tyiyn), som((row.tax_line as Record<string, unknown> | null)?.sales_tax_tyiyn),
            row.status, bishkek(row.paid_at), row.esf_number, row.offer_version, row.promo_code, row.void_reason,
        ]);
        return { ok: true, data: { filename: `kelchi-invoices-${query.from}-${query.to}.csv`, body: csv([header, ...rows]) } };
    }
    const { data, error } = await admin.from('billing_payments')
        .select('*,billing_invoices(number,buyer)')
        .gte('paid_on', query.from).lte('paid_on', query.to).order('paid_on').limit(10000);
    if (error) return loadFailed('AdminBillingExport', error);
    const ids = (data ?? []).map(row => row.id);
    const refunded = new Map<string, number>();
    if (ids.length) {
        const { data: refunds, error: refundError } = await admin.from('billing_refunds').select('payment_id,amount_tyiyn').in('payment_id', ids);
        if (refundError) return loadFailed('AdminBillingExport', refundError);
        for (const row of refunds ?? []) refunded.set(row.payment_id, (refunded.get(row.payment_id) ?? 0) + Number(row.amount_tyiyn));
    }
    const header = ['payment_id', 'invoice_number', 'biz_id', 'buyer_name', 'buyer_inn', 'method', 'amount_som', 'paid_on', 'bank_reference',
        'payer_name', 'payer_inn', 'status', 'reported_at', 'confirmed_at', 'kkm_receipt_no', 'reject_reason', 'refunded_som'];
    const rows = (data ?? []).map(row => {
        const invoice = (Array.isArray(row.billing_invoices) ? row.billing_invoices[0] : row.billing_invoices) as { number?: string; buyer?: unknown } | null;
        return [
            row.id, invoice?.number ?? '', row.biz_id, text(invoice?.buyer, 'legal_name'), text(invoice?.buyer, 'inn'), row.method,
            som(row.amount_tyiyn), row.paid_on, row.bank_reference, row.payer_name, row.payer_inn, row.status, bishkek(row.reported_at),
            bishkek(row.confirmed_at), row.kkm_receipt_no, row.reject_reason, refunded.has(row.id) ? som(refunded.get(row.id)) : '',
        ];
    });
    return { ok: true, data: { filename: `kelchi-payments-${query.from}-${query.to}.csv`, body: csv([header, ...rows]) } };
}
