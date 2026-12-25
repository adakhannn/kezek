import * as Crypto from 'expo-crypto';

import { translatePlural, type MobileI18nKey, type Translate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { getApiErrorStatus, getErrorMessage } from '../../../lib/errors';
import { supabase } from '../../../lib/supabase';
import { businessCommand } from '../assistant/assistantApi';
import { formatMoney } from '../opsKit/money';

/*
 * Visit packages of the website (/dashboard/visit-packages, /new, /[id]): the package types sold
 * to clients (api/dashboard/visit-package-plans), the sold packages (api/dashboard/visit-packages)
 * and the sale to one client (api/dashboard/clients/[clientId]/visit-packages).
 */

export type DiscountType = 'percent' | 'fixed_price';

export type VisitPackagePlan = {
    id: string;
    name_ru: string;
    name_ky: string | null;
    name_en: string | null;
    visit_count: number;
    validity_days: number;
    discount_type: DiscountType;
    discount_value: number;
    service_id: string | null;
    branch_ids: string[] | null;
    is_active: boolean;
    /** Sale price (wave 2b): the package is a prepayment; null: a discount card. Absent on an older server. */
    price?: number | null;
};

export type SoldPackageStatus = 'active' | 'expired' | 'used_up' | 'cancelled';

/**
 * GET /api/dashboard/visit-packages item (API_CONTRACT §3). The fields after `plan_visit_count` come with the
 * fix pack (D1 snapshot, D2 cancel); they are optional so the screen still works against an older server.
 */
export type SoldPackage = {
    id: string;
    /** null: the client deleted the account (MOBILE H2). */
    client_id: string | null;
    client_name: string | null;
    plan_id: string;
    remaining_visits: number;
    valid_until: string;
    purchased_at: string;
    plan_name_ru: string | null;
    plan_name_ky: string | null;
    plan_name_en: string | null;
    /** Deprecated: the plan's live count; only a fallback when `visits_total` is missing. */
    plan_visit_count: number | null;
    visits_total?: number | null;
    kind?: 'prepaid' | 'discount_card' | null;
    sale_price?: number | null;
    payment_method?: SalePaymentMethod | null;
    branch_id?: string | null;
    branch_name?: string | null;
    sold_by_name?: string | null;
    status?: SoldPackageStatus | null;
    /** What a cancel would refund now; null when already cancelled. */
    refund_preview?: number | null;
    cancelled_at?: string | null;
    cancel_reason?: string | null;
    cancelled_by_name?: string | null;
    refund_amount?: number | null;
};

/**
 * The sold list filters. The server's `status=expired` once meant "not active" (expired + used up +
 * cancelled) and may still for older deployments, so «Истёкшие» also keeps only rows whose own status is
 * expired (N1); used up and cancelled have their own chips.
 */
export type SoldStatusFilter = 'active' | 'expired' | 'used_up' | 'cancelled' | 'all';
export const SOLD_STATUS_FILTERS: SoldStatusFilter[] = ['active', 'expired', 'used_up', 'cancelled', 'all'];

export type PlanForm = {
    name_ru: string;
    name_ky: string | null;
    name_en: string | null;
    visit_count: number;
    validity_days: number;
    discount_type: DiscountType;
    discount_value: number;
    service_id: string | null;
    branch_ids: string[] | null;
    is_active?: boolean;
    /** The sale price; null keeps the plan a discount card. */
    price: number | null;
};

/** A new package type starts as on the website: 5 visits, 30 days, 10 % off, any service, all branches. */
export const NEW_PLAN_FORM: PlanForm = {
    name_ru: '',
    name_ky: null,
    name_en: null,
    visit_count: 5,
    validity_days: 30,
    discount_type: 'percent',
    discount_value: 10,
    service_id: null,
    branch_ids: null,
    price: null,
};

/** The first problem of the form, in the website's order and wording; null when it can be saved. */
export function planFormError(form: PlanForm, t: Translate): string | null {
    if (!form.name_ru.trim()) return t('ops.packages.form.error.nameRequired');
    if (!Number.isInteger(form.visit_count) || form.visit_count < 1 || form.visit_count > 1000) return t('ops.packages.form.error.visitCount');
    if (!Number.isInteger(form.validity_days) || form.validity_days < 1 || form.validity_days > 3650) return t('ops.packages.form.error.validityDays');
    if (form.price !== null && !isValidPlanPrice(form.price)) return t('ops.packages.form.error.price');
    // A prepaid plan (with a price) has no discount: the visit is worth price / visits; its fields are hidden.
    if (form.price === null) {
        if (form.discount_type === 'percent') {
            // 1..100, "12,5" is 12.5 % (the server takes decimals); no silent rounding.
            if (!Number.isFinite(form.discount_value) || form.discount_value < 1 || form.discount_value > 100 || !isWholeTyiyn(form.discount_value)) {
                return t('ops.packages.form.error.percentRange');
            }
        } else if (!isValidVisitPrice(form.discount_value)) {
            return t('ops.packages.form.error.visitPrice');
        }
    }
    return null;
}

/** A discount card's fixed price per visit: above 0 (0 made every visit free, MOBILE H1), at most 100 000, whole tyiyn. */
export function isValidVisitPrice(price: number): boolean {
    return Number.isFinite(price) && price > 0 && price <= 100_000 && isWholeTyiyn(price);
}

/** At most two decimals. */
function isWholeTyiyn(value: number): boolean {
    return Math.abs(Math.round(value * 100) - value * 100) < 1e-6;
}

/** The plan is a prepayment (a price is set or being typed): the form hides the discount fields. */
export function isPrepaidForm(form: Pick<PlanForm, 'price'>): boolean {
    return form.price !== null;
}

/** A sale price: above 0, at most 100 000 000, whole tyiyn (the server's rule). */
export function isValidPlanPrice(price: number): boolean {
    return Number.isFinite(price) && price > 0 && price <= 100_000_000 && Math.abs(Math.round(price * 100) - price * 100) < 1e-6;
}

/** The price field: empty is a discount card (null); a comma is the decimal mark; NaN when unreadable. */
export function parsePlanPrice(value: string): number | null {
    const normalized = value.replace(/\s/g, '').replace(',', '.');
    if (!normalized) return null;
    return /^\d+(\.\d+)?$/.test(normalized) ? Number(normalized) : Number.NaN;
}

/** The body of POST (create) or PATCH (edit) /api/dashboard/visit-package-plans. */
export function planPayload(form: PlanForm, isEdit: boolean) {
    return {
        name_ru: form.name_ru.trim(),
        name_ky: form.name_ky?.trim() || null,
        name_en: form.name_en?.trim() || null,
        visit_count: form.visit_count,
        validity_days: form.validity_days,
        // A prepaid plan has no discount (API_CONTRACT §1: optional and ignored); a card sends its terms.
        ...(form.price === null ? { discount_type: form.discount_type, discount_value: form.discount_value } : {}),
        service_id: form.service_id || null,
        branch_ids: form.branch_ids && form.branch_ids.length > 0 ? form.branch_ids : null,
        // Sent on create and edit, as on the website: null turns the plan back into a discount card.
        price: form.price,
        ...(isEdit && form.is_active !== undefined ? { is_active: form.is_active } : {}),
    };
}

/** Adds or removes a branch; no branch left means "every branch" (null), as on the website. */
export function toggleBranch(branchIds: string[] | null, id: string): string[] | null {
    const ids = new Set(branchIds ?? []);
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    return ids.size === 0 ? null : Array.from(ids);
}

/** '10%' or the fixed price per visit ('450 сом'). */
export function formatDiscount(plan: Pick<VisitPackagePlan, 'discount_type' | 'discount_value'>, t: Translate): string {
    return plan.discount_type === 'percent' ? `${plan.discount_value}%` : formatMoney(plan.discount_value, t);
}

/**
 * What a plan gives, as the list shows it (MOBILE H1/M1): a prepaid plan its price, a discount card its
 * percent or its price per visit (a fixed price is not "450 som off").
 */
export function planBenefit(plan: Pick<VisitPackagePlan, 'discount_type' | 'discount_value' | 'price'>, t: Translate): string {
    if (plan.price != null) return t('ops.packages.benefitPrepaid', { price: formatMoney(plan.price, t) });
    return plan.discount_type === 'percent'
        ? t('ops.packages.benefitPercent', { value: plan.discount_value })
        : t('ops.packages.benefitVisitPrice', { price: formatMoney(plan.discount_value, t) });
}

/** "any service, all branches" / "service, 2 branches" (website formatBinding). */
export function formatBinding(plan: Pick<VisitPackagePlan, 'service_id' | 'branch_ids'>, t: Translate): string {
    return [
        plan.service_id ? t('ops.packages.bindingService') : t('ops.packages.bindingAnyService'),
        plan.branch_ids && plan.branch_ids.length > 0
            ? translatePlural(t, 'ops.packages.bindingBranchCount', plan.branch_ids.length)
            : t('ops.packages.bindingAllBranches'),
    ].join(', ');
}

/** "Visits: 5, Validity (days): 30, Discount: 10%" as the sale dialog describes a plan. */
export function planTerms(plan: Pick<VisitPackagePlan, 'visit_count' | 'validity_days' | 'discount_type' | 'discount_value' | 'price'>, t: Translate): string {
    // A priced plan is a prepayment: its price is the term; a priceless plan shows its discount.
    return [
        `${t('ops.packages.sell.visitsLabel')}: ${plan.visit_count}`,
        `${t('ops.packages.sell.validityDaysLabel')}: ${plan.validity_days}`,
        plan.price != null
            ? `${t('ops.packages.sell.priceLabel')}: ${formatMoney(plan.price, t)}`
            : plan.discount_type === 'percent'
            ? `${t('ops.packages.sell.discountLabel')}: ${plan.discount_value}%`
            : `${t('ops.packages.sell.pricePerVisitLabel')}: ${formatMoney(plan.discount_value, t)}`,
    ].join(', ');
}

/** The plan name in the app language when the business filled it, else the Russian one. */
export function planName(plan: { name_ru: string | null; name_ky?: string | null; name_en?: string | null }, locale: string): string {
    return (locale === 'ky' && plan.name_ky) || (locale === 'en' && plan.name_en) || plan.name_ru || '';
}

type Envelope<T> = { ok?: boolean; data?: T; message?: string };

export async function fetchPlans(): Promise<VisitPackagePlan[]> {
    const response = await apiRequest<Envelope<{ plans?: VisitPackagePlan[] }>>('/api/dashboard/visit-package-plans');
    if (!response?.ok || !Array.isArray(response.data?.plans)) throw new Error('Unexpected plans response');
    return response.data.plans.map((plan) => ({ ...plan, discount_value: Number(plan.discount_value), price: plan.price == null ? null : Number(plan.price) }));
}

export async function fetchSoldPackages(status: SoldStatusFilter, branchId: string): Promise<SoldPackage[]> {
    const params: string[] = [];
    if (status !== 'all') params.push(`status=${status}`);
    if (branchId) params.push(`branchId=${encodeURIComponent(branchId)}`);
    const response = await apiRequest<Envelope<{ packages?: SoldPackage[] }>>(`/api/dashboard/visit-packages${params.length ? `?${params.join('&')}` : ''}`);
    if (!response?.ok || !Array.isArray(response.data?.packages)) throw new Error('Unexpected packages response');
    const packages = response.data.packages.map((pkg) => ({
        ...pkg,
        sale_price: numberOrNull(pkg.sale_price),
        refund_preview: pkg.refund_preview === undefined ? undefined : numberOrNull(pkg.refund_preview),
        refund_amount: numberOrNull(pkg.refund_amount),
    }));
    // Only «Истёкшие» needs a second look (N1): an older server still adds used up and cancelled to it.
    // A row without a status (an even older server) is kept as the server filtered it.
    return status === 'expired' ? packages.filter((pkg) => !pkg.status || pkg.status === 'expired') : packages;
}

function numberOrNull(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

/** The client of a sold package; a deleted account with no saved name must not crash the list (MOBILE H2). */
export function soldClientName(pkg: Pick<SoldPackage, 'client_id' | 'client_name'>, t: Translate): string {
    const name = pkg.client_name?.trim();
    if (name) return name;
    return pkg.client_id ? t('ops.packages.sold.clientNoName') : t('ops.packages.sold.clientDeleted');
}

/** "3 / 5": the visits left of the count sold (the plan may have been edited since, MOBILE M5). */
export function soldVisits(pkg: Pick<SoldPackage, 'remaining_visits' | 'visits_total' | 'plan_visit_count'>): string {
    const total = pkg.visits_total ?? pkg.plan_visit_count;
    return total != null ? `${pkg.remaining_visits} / ${total}` : String(pkg.remaining_visits);
}

export const SOLD_STATUS_LABEL: Record<SoldPackageStatus, MobileI18nKey> = {
    active: 'ops.packages.sold.state.active',
    expired: 'ops.packages.sold.state.expired',
    used_up: 'ops.packages.sold.state.usedUp',
    cancelled: 'ops.packages.sold.state.cancelled',
};

export const SOLD_STATUS_TONE: Record<SoldPackageStatus, 'success' | 'neutral' | 'warning' | 'danger'> = {
    active: 'success',
    expired: 'neutral',
    used_up: 'neutral',
    cancelled: 'danger',
};

/** The sale terms line: "Предоплата · 3 000 сом · Наличные" or "Клубная карта · бесплатно". */
export function soldSaleLine(pkg: Pick<SoldPackage, 'kind' | 'sale_price' | 'payment_method'>, t: Translate): string | null {
    if (pkg.kind === undefined && pkg.sale_price === undefined) return null;
    if (pkg.sale_price != null && pkg.sale_price > 0) {
        const kind = pkg.kind === 'discount_card' ? t('ops.packages.kindCard') : t('ops.packages.kindPrepaid');
        const method = pkg.payment_method ? t(PAYMENT_LABEL[pkg.payment_method]) : null;
        return [kind, formatMoney(pkg.sale_price, t), method].filter(Boolean).join(' · ');
    }
    return `${t('ops.packages.kindCard')} · ${t('ops.packages.sold.free')}`;
}

const PAYMENT_LABEL: Record<SalePaymentMethod, MobileI18nKey> = {
    cash: 'finance.payment.cash',
    card: 'finance.payment.card',
    transfer: 'finance.payment.transfer',
};

export function paymentMethodLabel(method: SalePaymentMethod | null | undefined, t: Translate): string | null {
    return method ? t(PAYMENT_LABEL[method]) : null;
}

/** A cancel is offered when the server can price it (`refund_preview` present) and the package is not cancelled. */
export function canCancelSold(pkg: Pick<SoldPackage, 'status' | 'refund_preview'>): boolean {
    return pkg.refund_preview !== undefined && pkg.refund_preview !== null && pkg.status !== 'cancelled';
}

export function isValidCancelReason(reason: string): boolean {
    const trimmed = reason.trim();
    return trimmed.length >= 3 && trimmed.length <= 500;
}

export type CancelResult = { refundAmount: number; refundMethod: SalePaymentMethod | null; alreadyCancelled: boolean };

/**
 * D2: POST /api/dashboard/visit-packages/{id}/cancel. The refund is computed by the server; the app sends
 * the amount the manager confirmed, and the server answers 409 PACKAGE_REFUND_CHANGED with the new amount
 * (details.refund) when a visit was used meanwhile.
 */
export async function cancelSoldPackage(bizId: string, packageId: string, input: { reason: string; requestId: string; expectedRefund: number | null }): Promise<CancelResult> {
    const response = await businessCommand<Envelope<{ refund_amount?: unknown; refund_method?: SalePaymentMethod | null; already_cancelled?: boolean }>>(
        bizId,
        `/api/dashboard/visit-packages/${encodeURIComponent(packageId)}/cancel`,
        {
            method: 'POST',
            body: JSON.stringify({
                reason: input.reason.trim(),
                request_id: input.requestId,
                ...(input.expectedRefund != null ? { expected_refund: input.expectedRefund } : {}),
            }),
        },
    );
    if (!response?.ok) throw new Error(response?.message || 'Cancel failed');
    return {
        refundAmount: numberOrNull(response.data?.refund_amount) ?? 0,
        refundMethod: response.data?.refund_method ?? null,
        alreadyCancelled: response.data?.already_cancelled === true,
    };
}

const PACKAGE_REFUSALS: Record<string, MobileI18nKey> = {
    PACKAGE_CANCELLED: 'ops.packages.error.packageCancelled',
    PACKAGE_VISIT_PENDING: 'ops.packages.error.visitPending',
};

/** details.code of a package API refusal ({ ok: false, details: { code } }), or null. */
export function packageErrorCode(error: unknown): string | null {
    const code = (error as { details?: { details?: { code?: unknown } } } | null)?.details?.details?.code;
    return typeof code === 'string' ? code : null;
}

/**
 * A business refusal the manager has to act on, not retry (S4, S5): 409 PACKAGE_CANCELLED (a revert or a
 * cancel on a cancelled package) and 409 PACKAGE_VISIT_PENDING (a cancel while a shift with a visit on the
 * package is open). The server's own text when it is in the app language, else ours; null for other errors.
 */
export function packageRefusalMessage(error: unknown, t: Translate): string | null {
    const key = PACKAGE_REFUSALS[packageErrorCode(error) ?? ''];
    if (!key) return null;
    const fallback = t(key);
    if (getApiErrorStatus(error) !== 409) return fallback;
    const message = getErrorMessage(error, fallback, t);
    return message === t('cabinet.error.conflict') ? fallback : message;
}

/** The new refund of a 409 PACKAGE_REFUND_CHANGED (details.refund), or null for any other error. */
export function changedRefund(error: unknown): number | null {
    const details = (error as { details?: { error?: unknown; details?: { code?: unknown; refund?: unknown } } } | null)?.details;
    if (details?.details?.code !== 'PACKAGE_REFUND_CHANGED') return null;
    return numberOrNull(details.details.refund);
}

export async function fetchDashboardBranches(): Promise<{ id: string; name: string }[]> {
    const response = await apiRequest<Envelope<{ id: string; name: string }[]>>('/api/dashboard/branches/list');
    return response?.ok && Array.isArray(response.data) ? response.data : [];
}

export async function deactivatePlan(bizId: string, planId: string): Promise<void> {
    const response = await businessCommand<Envelope<unknown>>(bizId, `/api/dashboard/visit-package-plans/${encodeURIComponent(planId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: false }),
    });
    if (!response?.ok) throw new Error(response?.message || 'Deactivation failed');
}

export async function savePlan(bizId: string, form: PlanForm, planId: string | undefined): Promise<void> {
    const response = await businessCommand<Envelope<unknown>>(
        bizId,
        planId ? `/api/dashboard/visit-package-plans/${encodeURIComponent(planId)}` : '/api/dashboard/visit-package-plans',
        { method: planId ? 'PATCH' : 'POST', body: JSON.stringify(planPayload(form, !!planId)) },
    );
    if (!response?.ok) throw new Error(response?.message || 'Save failed');
}

export type PlanFormOptions = {
    branches: { id: string; name: string }[];
    services: { id: string; name_ru: string; branch_id: string }[];
    plan: VisitPackagePlan | null;
};

/** The active branches and services of the form and, when editing, the plan (the website's server read). */
export async function fetchPlanFormOptions(bizId: string, planId?: string): Promise<PlanFormOptions> {
    const [branches, services, plan] = await Promise.all([
        supabase.from('branches').select('id,name').eq('biz_id', bizId).eq('is_active', true).order('name'),
        supabase.from('services').select('id,name_ru,branch_id').eq('biz_id', bizId).eq('active', true).order('name_ru'),
        planId
            ? supabase
                  .from('visit_package_plans')
                  .select('id,name_ru,name_ky,name_en,visit_count,validity_days,discount_type,discount_value,service_id,branch_ids,is_active,price')
                  .eq('id', planId)
                  .eq('biz_id', bizId)
                  .maybeSingle()
            : Promise.resolve({ data: null, error: null }),
    ]);
    // FE-08: empty lists after a failed read would drop the plan's service and branches on save.
    if (branches.error) throw branches.error;
    if (services.error) throw services.error;
    if (plan.error) throw plan.error;
    const row = plan.data as VisitPackagePlan | null;
    return {
        branches: (branches.data ?? []) as PlanFormOptions['branches'],
        services: (services.data ?? []) as PlanFormOptions['services'],
        plan: row ? { ...row, discount_value: Number(row.discount_value), price: row.price == null ? null : Number(row.price) } : null,
    };
}

/** A new key per sale attempt (API-11): a retry after a lost answer cannot sell a second package. */
export function newSaleKey(): string {
    return Crypto.randomUUID();
}

export type SalePaymentMethod = 'cash' | 'card' | 'transfer';

/**
 * The sale; `paymentMethod` is sent only for a priced plan (a prepayment), as on the website — a
 * discount card takes no money at the sale.
 */
export type SaleOptions = {
    paymentMethod?: SalePaymentMethod;
    /** The branch of the sale (required by the server when the business has more than one). */
    branchId?: string | null;
    /** The price the seller saw: the server answers 409 PACKAGE_PRICE_CHANGED when the plan's price is different now. */
    expectedPrice?: number | null;
    /**
     * The confirmed contact the client was found by on the desk (API_CONTRACT §2): it proves the person is
     * this business's client when they have no booking or package here yet.
     */
    clientPhone?: string | null;
    clientEmail?: string | null;
};

export async function sellPackage(bizId: string, clientId: string, planId: string, idempotencyKey: string, options: SaleOptions = {}): Promise<void> {
    const response = await businessCommand<Envelope<unknown>>(bizId, `/api/dashboard/clients/${encodeURIComponent(clientId)}/visit-packages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
            plan_id: planId,
            ...(options.paymentMethod ? { payment_method: options.paymentMethod } : {}),
            ...(options.branchId ? { branch_id: options.branchId } : {}),
            ...(options.expectedPrice !== undefined ? { expected_price: options.expectedPrice } : {}),
            ...(options.clientPhone ? { client_phone: options.clientPhone } : {}),
            ...(options.clientEmail ? { client_email: options.clientEmail } : {}),
        }),
    });
    if (!response?.ok) throw new Error(response?.message || 'Sale failed');
}

/** The branches a plan can be sold in: its own branches, or every branch when it has none. */
export function saleBranches<T extends { id: string }>(branches: T[], plan: Pick<VisitPackagePlan, 'branch_ids'> | null): T[] {
    const own = plan?.branch_ids ?? [];
    return own.length > 0 ? branches.filter((branch) => own.includes(branch.id)) : branches;
}

/**
 * After a sale, a cancel or a reverted use: the sold list, the finance packages section, the finance
 * totals, the cash report, the plan list and the client's card with the list it opens from (MOBILE M8) — a stale Sold list invited a second sale.
 */
export const PACKAGE_QUERY_KEYS = [
    ['manage-visit-sold'],
    ['manage-visit-plans'],
    ['manage-packages-finance'],
    ['manage-finance-all'],
    ['manage-cash-report'],
    ['manage-client-card'],
    ['manage-clients'],
] as const;

export function invalidatePackageQueries(queryClient: { invalidateQueries: (filters: { queryKey: readonly unknown[] }) => unknown }): void {
    for (const queryKey of PACKAGE_QUERY_KEYS) void queryClient.invalidateQueries({ queryKey });
}
