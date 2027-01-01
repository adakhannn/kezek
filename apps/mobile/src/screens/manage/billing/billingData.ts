import { formatInTimeZone } from 'date-fns-tz';
import { ApiError } from '@shared-client/api';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import type { Locale, MobileI18nKey, Translate } from '../../../i18n';
import { withLocaleHeader } from '../../../i18n/locale';
import { pluralForm } from '../../../i18n/plural';
import { apiRequest } from '../../../lib/api';
import { getMobileApiUrl } from '../../../lib/apiUrl';
import { supabase } from '../../../lib/supabase';
import { formatNumber } from '../../../utils/format';
import { staffErrorMessage } from '../../manageStaff/errors';
import { ensureCurrentBusiness } from '../currentBusiness';

/*
 * The business's Kelchi subscription (docs/billing/TARIFFS.md, API: docs/api/BUSINESS_WORKFLOWS.md
 * «Тариф и оплата»): GET /api/dashboard/billing and its owner commands, the invoice and the payment
 * report. Money of invoices is in tyiyn (1 som = 100), plan prices are whole som.
 */

export type BillingStatus = 'trialing' | 'active' | 'past_due' | 'free';
export type BillingCycle = 'month' | 'year';
export type PlanFeature = 'finance' | 'promotions' | 'analytics_full' | 'visit_packages' | 'gift_certificates' | 'branch_analytics' | 'priority_support';

export type PlanNames = { code: string; name_ru: string; name_ky: string | null; name_en: string | null };

export type BillingPlan = PlanNames & {
    price_month_som: number;
    price_year_som: number;
    /** null = unlimited */
    max_active_staff: number | null;
    max_branches: number;
    whatsapp_monthly_quota: number;
    /** Questions to the AI assistant «Помощник» a month (0 = not included); absent in an old API answer. */
    assistant_monthly_quota?: number;
    /** Client messages of «Чат-запись для клиентов» a month (0 = not included); absent in an old API answer. */
    client_assistant_monthly_quota?: number;
    features: PlanFeature[];
    sort: number;
};

export type Buyer = { legal_name?: string | null; inn?: string | null; address?: string | null };

export type Subscription = {
    plan_code: string;
    status: BillingStatus;
    billing_cycle: BillingCycle | null;
    trial_ends_at: string | null;
    current_period_start: string | null;
    current_period_end: string | null;
    grace_ends_at: string | null;
    pending_plan_code: string | null;
    cancel_at_period_end: boolean;
    price_locked_until: string | null;
    promo_code: string | null;
    buyer: Buyer | null;
};

/** The AI quotas are the effective ones (prelaunch, trial or plan values); absent before 20261231110000. */
export type Limits = {
    active_staff: number | null;
    branches: number | null;
    whatsapp_monthly: number | null;
    assistant_monthly?: number;
    client_assistant_monthly?: number;
};

export type Entitlements = {
    launched: boolean;
    plan: PlanNames | null;
    status: BillingStatus | null;
    subscription: Subscription | null;
    limits: Limits;
    usage: {
        active_staff: number;
        branches: number;
        whatsapp_this_month: number;
        assistant_this_month?: number;
        client_assistant_this_month?: number;
    };
    over_limit: { active_staff: boolean; branches: boolean };
    features: PlanFeature[];
    /**
     * Whether each AI feature answers now, as its reserve function decides, without amounts: off (quota or cost cap 0),
     * quota (used up), cost_cap (the month's spending limit reached), ok. Absent before 20261231110000.
     */
    ai_state?: { assistant: AiState; client_assistant: AiState };
    /** When the month's AI limits renew (the next month start in the business time zone). */
    ai_resets_at?: string | null;
};

export type AiState = 'ok' | 'quota' | 'cost_cap' | 'off';

export type InvoiceStatus = 'issued' | 'paid' | 'void';

export type InvoiceSummary = {
    id: string;
    number: string;
    plan_code: string;
    billing_cycle: BillingCycle;
    period_kind: 'new' | 'renewal' | 'upgrade';
    period_start: string | null;
    period_end: string | null;
    price_tyiyn: number;
    discount_tyiyn: number;
    total_tyiyn: number;
    tax_line: TaxLine | null;
    promo_code: string | null;
    status: InvoiceStatus;
    issued_at: string;
    due_at: string;
    paid_at: string | null;
    void_reason: string | null;
    has_pending_payment?: boolean;
};

export type TaxLine = {
    mode: 'none' | 'vat_included';
    vat_percent?: number | null;
    sales_tax_percent?: number | null;
    vat_tyiyn?: number | null;
    sales_tax_tyiyn?: number | null;
};

export type PaymentMethod = 'qr' | 'bank_transfer';

export type Payment = {
    id: string;
    invoice_id: string;
    method: PaymentMethod | 'card';
    amount_tyiyn: number;
    paid_on: string;
    bank_reference: string | null;
    payer_name: string | null;
    status: 'pending' | 'confirmed' | 'rejected';
    reject_reason: string | null;
    reported_at: string;
    confirmed_at: string | null;
    rejected_at: string | null;
    has_receipt: boolean;
    /** Sum of refunds recorded against this payment (0 when none). */
    refunded_tyiyn?: number;
};

export type PaymentInstructions = {
    name: string | null;
    inn: string | null;
    address: string | null;
    bank_name: string | null;
    bik: string | null;
    account: string | null;
    qr_payload: string | null;
    qr_image_url: string | null;
    phone: string | null;
    email: string | null;
};

export type BillingOverview = {
    launched: boolean;
    role: 'owner' | 'manager' | 'super_admin';
    can_manage: boolean;
    can_cancel_renewal: boolean;
    can_report_payment: boolean;
    entitlements: Entitlements;
    plans: BillingPlan[];
    offer: { version: string | null; url: string | null; tariff_rules_url: string | null; accepted: boolean; accepted_at: string | null; accepted_by_me: boolean };
    tax_profile: { mode: 'none' | 'vat_included'; vat_percent: number | null; sales_tax_percent: number | null };
    terms: { grace_days: number | null; trial_days: number | null; renewal_notice_days: number | null; refund_days: number };
    open_invoices: InvoiceSummary[];
    invoices: InvoiceSummary[];
    payments: Payment[];
    payment_instructions: PaymentInstructions | null;
    /** Who takes online bookings when there are more active masters than the plan allows; null otherwise. */
    online_staff?: OnlineStaff | null;
};

export type OnlineStaff = { limit: number; staff: { id: string; full_name: string; pinned: boolean; online: boolean }[] };

export type InvoiceDetail = {
    invoice: InvoiceSummary & { seller?: Record<string, unknown>; buyer?: Buyer; offer_version?: string; esf_number?: string | null };
    plan: PlanNames | null;
    payments: Payment[];
    payment_instructions: PaymentInstructions | null;
};

// ---------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------

type Envelope<T> = { ok?: boolean; data?: T; message?: string; error?: string };

async function call<T>(bizId: string, endpoint: string, init?: RequestInit): Promise<T> {
    await ensureCurrentBusiness(bizId);
    const response = await apiRequest<Envelope<T>>(endpoint, init);
    if (!response?.ok || response.data === undefined) {
        throw new ApiError(response?.message || 'Unexpected billing response', undefined, response);
    }
    return response.data;
}

const post = (body?: unknown): RequestInit => ({ method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

export const billingKeys = {
    overview: (bizId: string) => ['manage-billing', bizId] as const,
    invoice: (bizId: string, invoiceId: string) => ['manage-billing', bizId, 'invoice', invoiceId] as const,
};

export function fetchBillingOverview(bizId: string): Promise<BillingOverview> {
    return call<BillingOverview>(bizId, '/api/dashboard/billing');
}

export function fetchInvoice(bizId: string, invoiceId: string): Promise<InvoiceDetail> {
    return call<InvoiceDetail>(bizId, `/api/dashboard/billing/invoices/${encodeURIComponent(invoiceId)}`);
}

export type BuyerForm = { legal_name: string; inn: string; address: string };

export function saveBuyer(bizId: string, form: BuyerForm): Promise<{ buyer: Buyer }> {
    return call(bizId, '/api/dashboard/billing/buyer', post({
        legal_name: form.legal_name.trim(),
        inn: form.inn.trim(),
        address: form.address.trim(),
    }));
}

export function acceptOffer(bizId: string, offerVersion: string): Promise<{ offer_version: string; accepted_at: string }> {
    return call(bizId, '/api/dashboard/billing/accept-offer', post({ offer_version: offerVersion }));
}

export function issueInvoice(bizId: string, planCode: string, cycle: BillingCycle): Promise<{ invoice: InvoiceSummary; reused?: boolean }> {
    return call(bizId, '/api/dashboard/billing/invoices', post({ plan_code: planCode, billing_cycle: cycle }));
}

export function setRenewal(bizId: string, cancel: boolean): Promise<{ entitlements: Entitlements }> {
    return call(bizId, cancel ? '/api/dashboard/billing/cancel-renewal' : '/api/dashboard/billing/resume-renewal', post());
}

/** A cheaper paid plan from the next period; null removes the pending change. */
/** The owner keeps online booking for these masters (at most the plan's limit). */
export function setOnlineStaff(bizId: string, staffIds: string[]): Promise<{ hidden: string[] }> {
    return call(bizId, '/api/dashboard/billing/online-staff', post({ staff_ids: staffIds }));
}

export function setDowngrade(bizId: string, planCode: string | null): Promise<{ entitlements: Entitlements }> {
    return call(bizId, '/api/dashboard/billing/downgrade', post({ plan_code: planCode }));
}

export type ReceiptFile = { uri: string; mimeType?: string | null; fileName?: string | null; fileSize?: number | null };

export type ReportForm = {
    method: PaymentMethod;
    paid_on: string;
    bank_reference: string;
    payer_name: string;
    payer_inn: string;
};

/** The server's receipt limit: 5 MB (JPEG, PNG, WebP or PDF by its bytes). */
export const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;

export function reportPayload(form: ReportForm) {
    return {
        method: form.method,
        paid_on: form.paid_on,
        bank_reference: form.bank_reference.trim() || null,
        payer_name: form.payer_name.trim() || null,
        payer_inn: form.payer_inn.trim() || null,
    };
}

function receiptPart(file: ReceiptFile) {
    const type = file.mimeType && /^(image\/|application\/pdf)/.test(file.mimeType) ? file.mimeType : 'image/jpeg';
    const extension = type === 'application/pdf' ? 'pdf' : (type.split('/')[1] ?? 'jpg').replace('jpeg', 'jpg');
    // React Native's FormData takes a file as { uri, name, type }.
    return { uri: file.uri, name: file.fileName || `receipt.${extension}`, type } as unknown as Blob;
}

/**
 * «Я оплатил»: JSON without a receipt, multipart with one (the `receipt` field). The multipart body
 * goes through fetch directly: the shared client always sends JSON.
 */
export async function reportPayment(bizId: string, invoiceId: string, form: ReportForm, receipt: ReceiptFile | null): Promise<{ payment: Payment }> {
    const endpoint = `/api/dashboard/billing/invoices/${encodeURIComponent(invoiceId)}/report-payment`;
    if (!receipt) return call(bizId, endpoint, post(reportPayload(form)));

    await ensureCurrentBusiness(bizId);
    const body = new FormData();
    for (const [key, value] of Object.entries(reportPayload(form))) {
        if (value !== null) body.append(key, value);
    }
    body.append('receipt', receiptPart(receipt));
    const { data } = await supabase.auth.getSession();
    const headers = withLocaleHeader({ Accept: 'application/json' });
    if (data.session?.access_token) headers.Authorization = `Bearer ${data.session.access_token}`;
    const response = await fetch(`${getMobileApiUrl()}${endpoint}`, { method: 'POST', headers, body });
    let json: Envelope<{ payment: Payment }> | null = null;
    try {
        json = (await response.json()) as Envelope<{ payment: Payment }>;
    } catch {
        json = null;
    }
    if (!response.ok || !json?.ok || !json.data) {
        throw new ApiError(json?.message || json?.error || `HTTP ${response.status}`, response.status, json);
    }
    return json.data;
}

// ---------------------------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------------------------

/** The plan name in the app language. */
export function planName(plan: Pick<PlanNames, 'name_ru' | 'name_ky' | 'name_en'> | null | undefined, locale: Locale): string {
    if (!plan) return '';
    return (locale === 'ky' && plan.name_ky) || (locale === 'en' && plan.name_en) || plan.name_ru;
}

const PLAN_KEYS: Record<string, MobileI18nKey> = {
    start: 'billing.plan.start',
    studio: 'billing.plan.studio',
    salon: 'billing.plan.salon',
    network: 'billing.plan.network',
};

const FEATURE_KEYS: Record<string, MobileI18nKey> = {
    finance: 'billing.feature.finance',
    promotions: 'billing.feature.promotions',
    analytics_full: 'billing.feature.analytics_full',
    visit_packages: 'billing.feature.visit_packages',
    gift_certificates: 'billing.feature.gift_certificates',
    branch_analytics: 'billing.feature.branch_analytics',
    priority_support: 'billing.feature.priority_support',
};

/** The plan's name in the app language («Студия», «Тармак», «Network»), else its code. */
export function planLabel(code: string | null, t: Translate): string {
    if (!code) return '';
    const key = PLAN_KEYS[code];
    return key ? t(key) : code;
}

/** The section a paid feature opens («Акции»), or '' for an unknown one. */
export function featureLabel(feature: string | null, t: Translate): string {
    const key = feature ? FEATURE_KEYS[feature] : undefined;
    return key ? t(key) : '';
}

/** The paid features in catalog order. */
export const PLAN_FEATURES: PlanFeature[] = ['finance', 'promotions', 'analytics_full', 'visit_packages', 'gift_certificates', 'branch_analytics', 'priority_support'];

const BILLING_ERROR_KEYS: Record<string, MobileI18nKey> = {
    billing_not_launched: 'billing.error.notLaunched',
    billing_unavailable: 'billing.error.unavailable',
    offer_outdated: 'billing.error.offerOutdated',
    offer_not_accepted: 'billing.error.offerNotAccepted',
    buyer_missing: 'billing.error.buyerMissing',
    downgrade_next_period: 'billing.error.downgradeNextPeriod',
    payment_pending: 'billing.error.paymentPending',
    invoice_not_open: 'billing.error.invoiceNotOpen',
    too_many_reports: 'billing.error.tooManyReports',
    no_paid_period: 'billing.error.noPaidPeriod',
};

/** The `error` code of a billing command refusal (ApiError.details.error). */
export function billingErrorCode(error: unknown): string | null {
    const details = error && typeof error === 'object' ? (error as { details?: unknown }).details : null;
    const code = details && typeof details === 'object' ? (details as { error?: unknown }).error : null;
    return typeof code === 'string' ? code : null;
}

/**
 * The text of a failed billing command: a known refusal code in the app language, a readable server
 * message (validation, a rejected receipt; the API answers in the app language), else by status.
 */
export function billingErrorMessage(error: unknown, fallback: string, t: Translate): string {
    const code = billingErrorCode(error);
    const key = code ? BILLING_ERROR_KEYS[code] : undefined;
    if (key) return t(key);
    return staffErrorMessage(error, fallback, t);
}

/** The name of a plan by its code from the catalog, else the built-in name of the four plans, else the code. */
export function planNameByCode(code: string | null | undefined, plans: PlanNames[], t: Translate): string {
    if (!code) return '';
    const plan = plans.find((item) => item.code === code);
    return plan ? planName(plan, t.locale) : planLabel(code, t);
}

/** Tyiyn to som: 99000 → 990. */
export function tyiynToSom(tyiyn: number): number {
    return Math.round(tyiyn) / 100;
}

/** «990 сом», «990,50 сом» from tyiyn. */
export function formatTyiyn(tyiyn: number, t: Translate): string {
    return t('ops.finance.money', { amount: formatNumber(tyiynToSom(tyiyn), t.locale, 2) });
}

/** «2 490 сом» from whole som. */
export function formatSom(som: number, t: Translate): string {
    return t('ops.finance.money', { amount: formatNumber(som, t.locale, 0) });
}

export function planPrice(plan: Pick<BillingPlan, 'price_month_som' | 'price_year_som'>, cycle: BillingCycle): number {
    return cycle === 'year' ? plan.price_year_som : plan.price_month_som;
}

/** The business calendar day of an instant: '2026-12-17'. */
export function businessDay(iso: string | null | undefined, timeZone?: string | null): string {
    if (!iso) return '';
    const value = new Date(iso);
    if (!Number.isFinite(value.getTime())) return '';
    return formatInTimeZone(value, resolveBusinessTimeZone(timeZone), 'yyyy-MM-dd');
}

/** The calendar day before a 'YYYY-MM-DD' day ('' for anything else). */
export function previousDay(ymd: string): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
    const [year, month, day] = ymd.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
}

/** Whole days from now until `iso`, rounded up; 0 when it has passed. */
export function daysUntil(iso: string | null | undefined, now: Date = new Date()): number {
    if (!iso) return 0;
    const end = new Date(iso).getTime();
    if (!Number.isFinite(end)) return 0;
    return Math.max(0, Math.ceil((end - now.getTime()) / 86_400_000));
}

/**
 * `planLimits` of GET /api/dashboard/staff and /api/dashboard/branches: the plan in force and its
 * limits (null = unlimited); the block itself is null when the server could not read it.
 */
export type PlanLimits = {
    launched: boolean;
    plan_code: string | null;
    status: BillingStatus | null;
    active_staff: number | null;
    branches: number | null;
    whatsapp_monthly: number | null;
};

/** «Активных мастеров: 3 из 5» of the staff list, or null before launch and without a master limit. */
export function staffLimitLine(planLimits: PlanLimits | null | undefined, active: number, t: Translate): { text: string; over: boolean } | null {
    if (!planLimits?.launched || planLimits.active_staff === null || planLimits.active_staff === undefined) return null;
    const over = active > planLimits.active_staff;
    return {
        text: t(over ? 'billing.limits.staffOver' : 'billing.limits.staffUsage', { used: active, limit: planLimits.active_staff }),
        over,
    };
}

/** The branch limit notice after launch (the plan decides), or null before launch (the manual limit). */
export function branchPlanLimitText(planLimits: PlanLimits | null | undefined, branchLimit: number, t: Translate): string | null {
    if (!planLimits?.launched) return null;
    return t('billing.limits.branchPlan', { plan: planLabel(planLimits.plan_code, t), limit: branchLimit });
}

/** What the plan block shows: before launch, or the current subscription state. */
export type PlanState = 'prelaunch' | BillingStatus;

export function planState(overview: Pick<BillingOverview, 'launched' | 'entitlements'>): PlanState {
    if (!overview.launched || !overview.entitlements?.launched) return 'prelaunch';
    return overview.entitlements.status ?? 'free';
}

/** The code of the plan in force (Старт when the status is free). */
export function currentPlanCode(entitlements: Entitlements | null | undefined): string | null {
    return entitlements?.plan?.code ?? entitlements?.subscription?.plan_code ?? null;
}

export type UsageKey = 'active_staff' | 'branches' | 'whatsapp' | 'assistant' | 'client_assistant';

export type UsageRow = {
    key: UsageKey;
    used: number;
    /** null = unlimited */
    limit: number | null;
    /** 0..1 of the bar; 1 when the limit is reached or exceeded */
    share: number;
    over: boolean;
    full: boolean;
    /** WhatsApp or an AI feature that refuses now: off («не входит») or used up until resetsAt (quota or cost cap). */
    state?: AiState;
    resetsAt?: string | null;
};

function usageRow(key: UsageKey, used: number, limit: number | null, over: boolean, state?: AiState, resetsAt?: string | null): UsageRow {
    const safeUsed = Number.isFinite(used) ? Math.max(0, used) : 0;
    const exhausted = state === 'quota' || state === 'cost_cap';
    const share = limit === null ? 0 : exhausted ? 1 : limit <= 0 ? (safeUsed > 0 ? 1 : 0) : Math.min(1, safeUsed / limit);
    const row: UsageRow = { key, used: safeUsed, limit, share, over: over || (limit !== null && safeUsed > limit), full: exhausted || (limit !== null && safeUsed >= limit) };
    if (state) {
        row.state = state;
        row.resetsAt = resetsAt ?? null;
    }
    return row;
}

/**
 * The AI rows: questions to «Помощник» and client chat messages this month against the effective quotas (the
 * prelaunch and trial values apply there too). None when the server does not return them yet.
 */
export function aiUsageRows(entitlements: Entitlements | null | undefined): UsageRow[] {
    const rows: UsageRow[] = [];
    const limits = entitlements?.limits;
    if (typeof limits?.assistant_monthly === 'number') {
        rows.push(usageRow('assistant', entitlements?.usage?.assistant_this_month ?? 0, limits.assistant_monthly, false,
            entitlements?.ai_state?.assistant, entitlements?.ai_resets_at));
    }
    if (typeof limits?.client_assistant_monthly === 'number') {
        rows.push(usageRow('client_assistant', entitlements?.usage?.client_assistant_this_month ?? 0, limits.client_assistant_monthly, false,
            entitlements?.ai_state?.client_assistant, entitlements?.ai_resets_at));
    }
    return rows;
}

/** WhatsApp messages to clients this month: before launch the quota of the platform settings, after it the one of the plan. */
function whatsAppUsageRow(entitlements: Entitlements | null | undefined): UsageRow {
    const used = entitlements?.usage?.whatsapp_this_month ?? 0;
    const limit = entitlements?.limits?.whatsapp_monthly ?? null;
    // The messages renew with the AI limits, on the first day of the next month.
    const usedUp = limit !== null && limit > 0 && used >= limit;
    return usageRow('whatsapp', used, limit, false, usedUp ? 'quota' : undefined, entitlements?.ai_resets_at);
}

/** Before launch only what Kelchi pays for by the piece has limits: WhatsApp messages (no limit from a server without it) and the AI features. */
export function prelaunchUsageRows(entitlements: Entitlements | null | undefined): UsageRow[] {
    const whatsapp = whatsAppUsageRow(entitlements);
    return [...(whatsapp.limit === null ? [] : [whatsapp]), ...aiUsageRows(entitlements)];
}

/** Usage against the limits of the plan in force: masters, branches, WhatsApp and the AI features this month. */
export function usageRows(entitlements: Entitlements): UsageRow[] {
    return [
        usageRow('active_staff', entitlements.usage?.active_staff ?? 0, entitlements.limits?.active_staff ?? null, Boolean(entitlements.over_limit?.active_staff)),
        usageRow('branches', entitlements.usage?.branches ?? 0, entitlements.limits?.branches ?? null, Boolean(entitlements.over_limit?.branches)),
        whatsAppUsageRow(entitlements),
        ...aiUsageRows(entitlements),
    ];
}

/** A count with the thousands separator of the money («1 000», en «1,000»), as the site's formatCount. */
export function formatCount(value: number, t: Translate): string {
    return formatNumber(value, t.locale, 0);
}

/** «100 вопросов» / «1 000 сообщений»: an AI quota with its noun in the plural form of the count. */
export function aiCountText(kind: 'questions' | 'messages', count: number, t: Translate): string {
    const form = pluralForm(count, t.locale);
    const key: MobileI18nKey = kind === 'questions' ? `billing.count.questions.${form}` : `billing.count.messages.${form}`;
    return t(key, { count: formatCount(count, t) });
}

/**
 * The two AI lines of a plan, as on the site: «ИИ-помощник: 100 вопросов в месяц», «Чат-запись для клиентов: не
 * входит» when the quota is 0 (the server sends 0 for a cost cap of 0 too). No lines for a plan row without the columns.
 */
export function aiPlanLines(plan: Pick<BillingPlan, 'assistant_monthly_quota' | 'client_assistant_monthly_quota'>, t: Translate): string[] {
    const lines: string[] = [];
    if (typeof plan.assistant_monthly_quota === 'number') {
        lines.push(plan.assistant_monthly_quota > 0
            ? t('billing.plans.assistant', { value: aiCountText('questions', plan.assistant_monthly_quota, t) })
            : t('billing.plans.noAssistant'));
    }
    if (typeof plan.client_assistant_monthly_quota === 'number') {
        lines.push(plan.client_assistant_monthly_quota > 0
            ? t('billing.plans.clientChat', { value: aiCountText('messages', plan.client_assistant_monthly_quota, t) })
            : t('billing.plans.noClientChat'));
    }
    return lines;
}

/**
 * During a trial, one note per AI feature whose trial limit is below the plan's own quota (as the site): none when they
 * are equal, the feature is off, or the plan is not in the catalog.
 */
export function aiTrialNotes(overview: Pick<BillingOverview, 'entitlements' | 'plans'>, t: Translate): { key: 'assistant' | 'client_assistant'; text: string }[] {
    const ent = overview.entitlements;
    if (ent?.status !== 'trialing') return [];
    const plan = overview.plans.find((item) => item.code === currentPlanCode(ent));
    if (!plan) return [];
    const notes: { key: 'assistant' | 'client_assistant'; text: string }[] = [];
    const assistant = ent.limits?.assistant_monthly;
    if (typeof assistant === 'number' && assistant > 0 && typeof plan.assistant_monthly_quota === 'number' && assistant < plan.assistant_monthly_quota) {
        notes.push({ key: 'assistant', text: t('billing.usage.assistantTrialNote', {
            limit: aiCountText('questions', assistant, t), plan: aiCountText('questions', plan.assistant_monthly_quota, t),
        }) });
    }
    const chat = ent.limits?.client_assistant_monthly;
    if (typeof chat === 'number' && chat > 0 && typeof plan.client_assistant_monthly_quota === 'number' && chat < plan.client_assistant_monthly_quota) {
        notes.push({ key: 'client_assistant', text: t('billing.usage.clientAssistantTrialNote', {
            limit: aiCountText('messages', chat, t), plan: aiCountText('messages', plan.client_assistant_monthly_quota, t),
        }) });
    }
    return notes;
}

/** True when the business has more active masters or branches than the plan allows. */
export function isOverLimit(entitlements: Entitlements | null | undefined): boolean {
    return Boolean(entitlements?.over_limit?.active_staff || entitlements?.over_limit?.branches);
}

/**
 * What choosing `target` means for the owner:
 * - current: the plan in force (active or past due on the same plan, or the pending renewal);
 * - free: Старт (no invoice; a paid subscription is cancelled at the period end instead);
 * - downgrade: a cheaper paid plan while a paid period runs (applies from the next period);
 * - buy: an invoice (new, renewal of a lapsed plan, or an upgrade).
 */
export type PlanChoice = 'current' | 'free' | 'downgrade' | 'buy';

export function planChoice(target: BillingPlan, entitlements: Entitlements, plans: BillingPlan[]): PlanChoice {
    const status = entitlements.status;
    const paid = status === 'active' || status === 'past_due';
    const currentCode = currentPlanCode(entitlements);
    if (target.price_month_som <= 0) return 'free';
    if (paid && target.code === currentCode) return 'current';
    if (!paid) return 'buy';
    const current = plans.find((plan) => plan.code === currentCode);
    if (current && target.price_month_som < current.price_month_som) return 'downgrade';
    return 'buy';
}

/** The plan in force marked «Текущий»: Старт on the free status, the paid plan otherwise; none during a trial. */
export function isCurrentPlan(target: BillingPlan, entitlements: Entitlements): boolean {
    const status = entitlements.status;
    if (status === 'free') return target.price_month_som <= 0;
    if (status === 'trialing') return false;
    return currentPlanCode(entitlements) === target.code;
}

/** The next step of the owner's choice: buyer details, then the offer, then the invoice. */
export type ChooseStep = 'buyer' | 'offer';

export function hasBuyer(buyer: Buyer | null | undefined): boolean {
    return Boolean(buyer?.legal_name?.trim() && buyer?.inn && /^\d{14}$/.test(buyer.inn) && buyer?.address?.trim());
}

export function firstChooseStep(overview: Pick<BillingOverview, 'entitlements'>): ChooseStep {
    return hasBuyer(overview.entitlements?.subscription?.buyer) ? 'offer' : 'buyer';
}

export type BuyerErrors = Partial<Record<keyof BuyerForm, MobileI18nKey>>;

/** The server's rules (buyerSchema): name 2–300, ИНН 14 digits, address 5–500. */
export function buyerFormErrors(form: BuyerForm): BuyerErrors {
    const errors: BuyerErrors = {};
    const name = form.legal_name.trim();
    const address = form.address.trim();
    if (name.length < 2 || name.length > 300) errors.legal_name = 'billing.buyer.error.legalName';
    if (!/^\d{14}$/.test(form.inn.trim())) errors.inn = 'billing.buyer.error.inn';
    if (address.length < 5 || address.length > 500) errors.address = 'billing.buyer.error.address';
    return errors;
}

export type ReportErrors = Partial<Record<keyof ReportForm | 'evidence', MobileI18nKey>>;

/**
 * The server's rules (reportPaymentSchema and the evidence check): a payment date not after today,
 * a bank reference or a receipt, reference ≤ 100, payer ≤ 200, payer ИНН 14 digits when given.
 */
export function reportFormErrors(form: ReportForm, hasReceipt: boolean, today: string): ReportErrors {
    const errors: ReportErrors = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.paid_on)) errors.paid_on = 'billing.report.error.date';
    else if (form.paid_on > today) errors.paid_on = 'billing.report.error.dateFuture';
    if (form.bank_reference.trim().length > 100) errors.bank_reference = 'billing.report.error.reference';
    if (form.payer_name.trim().length > 200) errors.payer_name = 'billing.report.error.payer';
    if (form.payer_inn.trim() && !/^\d{14}$/.test(form.payer_inn.trim())) errors.payer_inn = 'billing.report.error.payerInn';
    if (!form.bank_reference.trim() && !hasReceipt) errors.evidence = 'billing.report.error.evidence';
    return errors;
}

/** The state of an invoice as the owner sees it. */
export type InvoiceView = 'paid' | 'void' | 'review' | 'rejected' | 'awaiting';

export function invoiceView(invoice: Pick<InvoiceSummary, 'id' | 'status' | 'has_pending_payment'>, payments: Pick<Payment, 'invoice_id' | 'status' | 'reported_at'>[]): InvoiceView {
    if (invoice.status === 'paid') return 'paid';
    if (invoice.status === 'void') return 'void';
    const own = payments.filter((payment) => payment.invoice_id === invoice.id)
        .sort((a, b) => (a.reported_at < b.reported_at ? 1 : -1));
    if (invoice.has_pending_payment || own.some((payment) => payment.status === 'pending')) return 'review';
    if (own[0]?.status === 'rejected') return 'rejected';
    return 'awaiting';
}

/** The latest rejection reason of an invoice, if its latest report was rejected. */
export function lastRejection(invoiceId: string, payments: Payment[]): string | null {
    const latest = payments.filter((payment) => payment.invoice_id === invoiceId)
        .sort((a, b) => (a.reported_at < b.reported_at ? 1 : -1))[0];
    return latest?.status === 'rejected' ? latest.reject_reason : null;
}

/** «Я оплатил» is offered for an open invoice without a report under review. */
export function canReport(view: InvoiceView): boolean {
    return view === 'awaiting' || view === 'rejected';
}

/** The payment purpose to put into the bank transfer. */
export function paymentPurpose(invoice: Pick<InvoiceSummary, 'number'>, t: Translate): string {
    return t('billing.invoice.purposeText', { number: invoice.number });
}

/** The QR to show: a picture by URL, else a code drawn from the payload, else none. */
export function qrSource(instructions: PaymentInstructions | null | undefined): { kind: 'image'; uri: string } | { kind: 'payload'; value: string } | null {
    if (!instructions) return null;
    if (instructions.qr_image_url && /^https:\/\//i.test(instructions.qr_image_url)) return { kind: 'image', uri: instructions.qr_image_url };
    if (instructions.qr_payload) return { kind: 'payload', value: instructions.qr_payload };
    return null;
}
