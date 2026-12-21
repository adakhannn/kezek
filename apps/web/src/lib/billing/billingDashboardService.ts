import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import { serverBillingRu } from '@/app/_components/i18n/dictionaries/serverBilling.ru';
import { PLAN_CATALOG_COLUMNS, publicEntitlements, publicPlanRow } from '@/lib/billing/aiPlanQuotas';
import { billingFailure, type BillingFailure } from '@/lib/billing/billingErrors';
import { offerUrlOrDefault, tariffRulesUrlOrDefault } from '@/lib/billing/billingLinks';
import { checkImageUpload } from '@/lib/imageUpload';
import { logError, logWarn } from '@/lib/log';
import { nullableArg, type DbClient } from '@/lib/supabaseTypes';

/**
 * The «Тариф и оплата» section of a business (docs/billing/TARIFFS.md §7, §9): what the owner and the
 * managers see, and the owner's commands. Every write is a service-role SQL command of
 * 20261203090000_billing_tariffs.sql; the HTTP layer has already checked who the caller is.
 */

export type BillingRole = 'owner' | 'manager' | 'super_admin';

type Admin = Pick<DbClient, 'from' | 'rpc' | 'storage'>;
type Ok<T> = { ok: true; data: T };
export type BillingResult<T> = Ok<T> | BillingFailure;

const M = serverBillingRu;
const RECEIPTS_BUCKET = 'billing-receipts';
export const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;

const INVOICE_SUMMARY = 'id,number,plan_code,billing_cycle,period_kind,period_start,period_end,price_tyiyn,discount_tyiyn,total_tyiyn,tax_line,promo_code,status,issued_at,due_at,paid_at,void_reason';
const PAYMENT_SUMMARY = 'id,invoice_id,method,amount_tyiyn,paid_on,bank_reference,payer_name,status,reject_reason,reported_at,confirmed_at,rejected_at,receipt_path';

const loadFailed = (scope: string, error: unknown): BillingFailure => billingFailure(scope, error, M['server.billing.loadFailed']);

/** The seller details an owner needs to pay (no internal fields). */
export function paymentInstructions(seller: unknown) {
    const s = (seller && typeof seller === 'object' ? seller : {}) as Record<string, unknown>;
    const text = (key: string) => (typeof s[key] === 'string' && (s[key] as string).trim() ? (s[key] as string).trim() : null);
    return {
        name: text('name'),
        inn: text('inn'),
        address: text('address'),
        bank_name: text('bank_name'),
        bik: text('bik'),
        account: text('account'),
        qr_payload: text('qr_payload'),
        qr_image_url: text('qr_image_url'),
        phone: text('phone'),
        email: text('email'),
    };
}

type PaymentRow = { id: string; invoice_id: string; status: string; receipt_path: string | null } & Record<string, unknown>;
type RefundRow = { payment_id: string; amount_tyiyn: number };

type OnlineStaffRow = { id: string; full_name: string | null; online_pinned: boolean | null };

/**
 * The active masters and who of them takes online bookings, or null when every active master does
 * (before launch, an unlimited plan, or within the limit). online_hidden_staff_ids answers for the
 * public (service role has no auth.uid()), so it is the clients' view.
 */
function onlineStaff(entitlements: unknown, rows: unknown, hidden: unknown) {
    const ent = (entitlements ?? {}) as { launched?: boolean; limits?: { active_staff?: number | null } };
    const limit = ent.limits?.active_staff ?? null;
    const staff = (Array.isArray(rows) ? rows : []) as OnlineStaffRow[];
    if (!ent.launched || limit === null || staff.length <= limit) return null;
    const hiddenIds = new Set(Array.isArray(hidden) ? (hidden as string[]) : []);
    return {
        limit,
        staff: staff.map(row => ({ id: row.id, full_name: row.full_name ?? '', pinned: Boolean(row.online_pinned), online: !hiddenIds.has(row.id) })),
    };
}

/** Refunded amount per payment, so a refunded payment does not read as simply "confirmed". */
function refundedByPayment(rows: RefundRow[] | null): Map<string, number> {
    const sums = new Map<string, number>();
    for (const row of rows ?? []) sums.set(row.payment_id, (sums.get(row.payment_id) ?? 0) + Number(row.amount_tyiyn));
    return sums;
}

/** A payment as clients see it: the storage path is replaced by has_receipt; refunds are summed. */
function publicPayment(row: PaymentRow, refunded: Map<string, number> = new Map()) {
    const { receipt_path: receiptPath, ...rest } = row;
    return { ...rest, has_receipt: Boolean(receiptPath), refunded_tyiyn: refunded.get(row.id) ?? 0 };
}

/**
 * GET /api/dashboard/billing: entitlements, subscription, plan catalog, invoices, payments, the offer
 * and, while an invoice is open, the payment instructions.
 */
export async function loadBillingOverview(admin: Admin, bizId: string, userId: string, role: BillingRole): Promise<BillingResult<Record<string, unknown>>> {
    const [entitlements, settings, plans, invoices, payments, acceptance, refunds, activeStaff, hiddenStaff] = await Promise.all([
        admin.rpc('business_entitlements', { p_biz: bizId }),
        admin.from('billing_settings')
            .select('launched_at,seller,tax_profile,offer_version,offer_url,tariff_rules_url,grace_days,trial_days,renewal_notice_days')
            .eq('id', true).maybeSingle(),
        admin.from('billing_plans')
            .select(PLAN_CATALOG_COLUMNS)
            .eq('is_public', true).order('sort'),
        admin.from('billing_invoices').select(INVOICE_SUMMARY).eq('biz_id', bizId).order('issued_at', { ascending: false }).limit(24),
        admin.from('billing_payments').select(PAYMENT_SUMMARY).eq('biz_id', bizId).order('reported_at', { ascending: false }).limit(24),
        admin.from('billing_offer_acceptances').select('offer_version,accepted_at,user_id').eq('biz_id', bizId)
            .order('accepted_at', { ascending: false }).limit(20),
        admin.from('billing_refunds').select('payment_id,amount_tyiyn').eq('biz_id', bizId),
        // Who takes online bookings when there are more active masters than the plan allows (20261206090000).
        admin.from('staff').select('id,full_name,online_pinned,created_at').eq('biz_id', bizId).eq('is_active', true)
            .order('online_pinned', { ascending: false }).order('created_at').order('id'),
        admin.rpc('online_hidden_staff_ids', { p_biz: bizId }),
    ]);
    const failed = [entitlements, settings, plans, invoices, payments, acceptance, refunds, activeStaff].find(result => result.error);
    if (failed?.error) return loadFailed('BillingOverview', failed.error);

    const offerVersion = settings.data?.offer_version ?? null;
    const accepted = (acceptance.data ?? []).find(row => row.offer_version === offerVersion) ?? null;
    const paymentRows = (payments.data ?? []) as PaymentRow[];
    const invoiceRows = invoices.data ?? [];
    const pendingByInvoice = new Set(paymentRows.filter(row => row.status === 'pending').map(row => row.invoice_id));
    const openInvoices = invoiceRows.filter(row => row.status === 'issued')
        .map(row => ({ ...row, has_pending_payment: pendingByInvoice.has(row.id) }));
    const tax = (settings.data?.tax_profile ?? {}) as Record<string, unknown>;
    return {
        ok: true,
        data: {
            launched: Boolean(settings.data?.launched_at),
            role,
            can_manage: role === 'owner',
            can_cancel_renewal: role === 'owner' || role === 'super_admin',
            can_report_payment: true,
            entitlements: publicEntitlements(entitlements.data),
            // Effective AI quotas (a cost cap of 0 reads «не входит»); the caps themselves stay here.
            plans: (plans.data ?? []).map(row => publicPlanRow(row as Parameters<typeof publicPlanRow>[0])),
            offer: {
                version: offerVersion,
                // Empty settings point to the site's offer and rules pages (/legal/*).
                url: offerUrlOrDefault(settings.data?.offer_url),
                tariff_rules_url: tariffRulesUrlOrDefault(settings.data?.tariff_rules_url),
                accepted: Boolean(accepted),
                accepted_at: accepted?.accepted_at ?? null,
                accepted_by_me: Boolean(accepted && accepted.user_id === userId),
            },
            tax_profile: { mode: tax.mode ?? 'none', vat_percent: tax.vat_percent ?? null, sales_tax_percent: tax.sales_tax_percent ?? null },
            terms: {
                grace_days: settings.data?.grace_days ?? null,
                trial_days: settings.data?.trial_days ?? null,
                renewal_notice_days: settings.data?.renewal_notice_days ?? null,
                refund_days: 14,
            },
            open_invoices: openInvoices,
            invoices: invoiceRows.map(row => ({ ...row, has_pending_payment: pendingByInvoice.has(row.id) })),
            payments: paymentRows.map(row => publicPayment(row, refundedByPayment(refunds.data as RefundRow[] | null))),
            payment_instructions: openInvoices.length > 0 ? paymentInstructions(settings.data?.seller) : null,
            online_staff: onlineStaff(entitlements.data, activeStaff.data, hiddenStaff.error ? null : hiddenStaff.data),
        },
    };
}

export const buyerSchema = z.object({
    legal_name: z.string().trim().min(2).max(300),
    inn: z.string().trim().regex(/^\d{14}$/),
    address: z.string().trim().min(5).max(500),
}).strict();

export async function setBillingBuyer(admin: Admin, bizId: string, userId: string, body: z.infer<typeof buyerSchema>): Promise<BillingResult<unknown>> {
    const { data, error } = await admin.rpc('set_billing_buyer', {
        p_biz: bizId, p_legal_name: body.legal_name, p_inn: body.inn, p_address: body.address, p_actor: userId,
    });
    if (error) return billingFailure('BillingBuyer', error);
    return { ok: true, data: { buyer: data } };
}

export const acceptOfferSchema = z.object({ offer_version: z.string().trim().min(1).max(40) }).strict();

export async function acceptBillingOffer(admin: Admin, params: {
    bizId: string; userId: string; offerVersion: string; ip: string | null; userAgent: string | null;
}): Promise<BillingResult<unknown>> {
    const { data, error } = await admin.rpc('accept_billing_offer', {
        p_biz: params.bizId,
        p_user: params.userId,
        p_offer_version: params.offerVersion,
        p_ip: nullableArg(params.ip),
        p_user_agent: nullableArg(params.userAgent),
    });
    if (error) return billingFailure('BillingOffer', error);
    return { ok: true, data };
}

export const issueInvoiceSchema = z.object({
    plan_code: z.string().trim().regex(/^[a-z][a-z0-9_]{1,30}$/),
    billing_cycle: z.enum(['month', 'year']),
}).strict();

/** The owner's invoice: the kind (new / renewal / upgrade) is decided by the database. */
export async function issueBillingInvoice(admin: Admin, bizId: string, userId: string, body: z.infer<typeof issueInvoiceSchema>, promo: string | null = null) {
    const { data, error } = await admin.rpc('issue_billing_invoice', {
        p_biz: bizId,
        p_plan: body.plan_code,
        p_cycle: body.billing_cycle,
        p_kind: nullableArg<string>(null),
        p_actor: userId,
        p_promo: nullableArg(promo),
    });
    if (error) return billingFailure('BillingInvoiceIssue', error);
    return { ok: true as const, data: { invoice: data } };
}

export const reportPaymentSchema = z.object({
    method: z.enum(['qr', 'bank_transfer']),
    paid_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    bank_reference: z.string().trim().max(100).optional().nullable(),
    payer_name: z.string().trim().max(200).optional().nullable(),
    payer_inn: z.string().trim().regex(/^\d{14}$/).optional().nullable().or(z.literal('')),
}).strict();

export type ReportPaymentInput = z.infer<typeof reportPaymentSchema>;

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

/** The receipt type from its first bytes: JPEG, PNG, WebP (image check) or PDF; null otherwise. */
export function receiptKind(bytes: Uint8Array): { contentType: string; extension: string } | null {
    if (bytes.length === 0 || bytes.length > RECEIPT_MAX_BYTES) return null;
    if (PDF_MAGIC.every((byte, i) => bytes[i] === byte)) return { contentType: 'application/pdf', extension: 'pdf' };
    const image = checkImageUpload(bytes);
    return image.ok ? { contentType: image.type, extension: image.extension } : null;
}

/**
 * Report a payment of an open invoice (owner or manager). An optional receipt goes to the private
 * bucket billing-receipts under {biz}/{invoice}/ before the command; a refused command removes it.
 */
export async function reportBillingPayment(admin: Admin, params: {
    bizId: string; userId: string; invoiceId: string; input: ReportPaymentInput; receipt: File | null;
}): Promise<BillingResult<unknown>> {
    const { bizId, userId, invoiceId, input, receipt } = params;
    let receiptPath: string | null = null;
    if (receipt) {
        const bytes = new Uint8Array(await receipt.arrayBuffer());
        const kind = receiptKind(bytes);
        if (!kind) return { ok: false, status: 400, error: 'validation', message: M['server.billing.receiptInvalid'] };
        receiptPath = `${bizId}/${invoiceId}/${Date.now()}-${randomUUID().slice(0, 8)}.${kind.extension}`;
        const { error: uploadError } = await admin.storage.from(RECEIPTS_BUCKET).upload(receiptPath, bytes, {
            contentType: kind.contentType, upsert: false,
        });
        if (uploadError) {
            logError('BillingReceipt', 'Receipt upload failed', { bizId, invoiceId, error: uploadError });
            return { ok: false, status: 500, error: 'internal', message: M['server.billing.receiptSaveFailed'] };
        }
    }
    const { data, error } = await admin.rpc('report_billing_payment', {
        p_invoice: invoiceId,
        p_biz: bizId,
        p_method: input.method,
        p_paid_on: input.paid_on,
        p_bank_reference: nullableArg(input.bank_reference || null),
        p_payer_name: nullableArg(input.payer_name || null),
        p_payer_inn: nullableArg(input.payer_inn || null),
        p_receipt_path: nullableArg(receiptPath),
        p_actor: userId,
    });
    if (error) {
        if (receiptPath) {
            const { error: removeError } = await admin.storage.from(RECEIPTS_BUCKET).remove([receiptPath]);
            if (removeError) logWarn('BillingReceipt', 'Unused receipt was not removed', { receiptPath, error: removeError });
        }
        return billingFailure('BillingPaymentReport', error);
    }
    return { ok: true, data: { payment: publicPayment(data as unknown as PaymentRow) } };
}

export async function setBillingRenewal(admin: Admin, bizId: string, userId: string, cancel: boolean): Promise<BillingResult<unknown>> {
    const { data, error } = await admin.rpc('set_billing_cancel_at_period_end', { p_biz: bizId, p_cancel: cancel, p_actor: userId });
    if (error) return billingFailure('BillingRenewal', error);
    return { ok: true, data: { entitlements: publicEntitlements(data) } };
}

export const onlineStaffSchema = z.object({ staff_ids: z.array(z.string().uuid()).max(1000) }).strict();

/** The masters the owner keeps bookable online when the business has more than the plan allows. */
export async function setOnlineStaff(admin: Admin, bizId: string, userId: string, staffIds: string[]): Promise<BillingResult<unknown>> {
    const { data, error } = await admin.rpc('set_online_staff', { p_biz: bizId, p_staff_ids: staffIds, p_actor: userId });
    if (error) return billingFailure('BillingOnlineStaff', error);
    return { ok: true, data };
}

export const downgradeSchema = z.object({ plan_code: z.string().trim().regex(/^[a-z][a-z0-9_]{1,30}$/).nullable() }).strict();

export async function setBillingDowngrade(admin: Admin, bizId: string, userId: string, planCode: string | null): Promise<BillingResult<unknown>> {
    const { data, error } = await admin.rpc('set_billing_pending_downgrade', { p_biz: bizId, p_plan: nullableArg(planCode), p_actor: userId });
    if (error) return billingFailure('BillingDowngrade', error);
    return { ok: true, data: { entitlements: publicEntitlements(data) } };
}

/** GET /api/dashboard/billing/invoices/[id]: the printable invoice (snapshots as issued) and its payments. */
export async function loadBillingInvoice(admin: Admin, bizId: string, invoiceId: string): Promise<BillingResult<unknown>> {
    const [invoice, payments, refunds] = await Promise.all([
        admin.from('billing_invoices').select('*').eq('id', invoiceId).eq('biz_id', bizId).maybeSingle(),
        admin.from('billing_payments').select(PAYMENT_SUMMARY).eq('invoice_id', invoiceId).eq('biz_id', bizId).order('reported_at'),
        admin.from('billing_refunds').select('payment_id,amount_tyiyn').eq('invoice_id', invoiceId).eq('biz_id', bizId),
    ]);
    const failed = [invoice, payments, refunds].find(result => result.error);
    if (failed?.error) return loadFailed('BillingInvoice', failed.error);
    if (!invoice.data) return { ok: false, status: 404, error: 'not_found', message: M['server.billing.invoiceNotFound'] };
    const plan = await admin.from('billing_plans').select('code,name_ru,name_ky,name_en').eq('code', invoice.data.plan_code).maybeSingle();
    if (plan.error) return loadFailed('BillingInvoice', plan.error);
    return {
        ok: true,
        data: {
            invoice: { ...invoice.data, issued_by: undefined },
            plan: plan.data,
            payments: ((payments.data ?? []) as PaymentRow[]).map(row => publicPayment(row, refundedByPayment(refunds.data as RefundRow[] | null))),
            payment_instructions: invoice.data.status === 'issued' ? paymentInstructions(invoice.data.seller) : null,
        },
    };
}
