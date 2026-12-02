import type {
    BillingCatalogPlan,
    BillingCycle,
    BillingEntitlements,
    BillingOverview,
    BillingSeller,
    PaymentInstructions,
} from '@/lib/billing/billingTypes';

/**
 * Pure rules of the plan choice flow (TARIFFS §3, §6а): which kind of change a plan is for the
 * current subscription and which step comes first. The database decides again when the invoice is
 * issued (409 downgrade_next_period, buyer_missing, offer_not_accepted).
 */

export type PlanChangeKind = 'new' | 'renewal' | 'upgrade' | 'downgrade' | 'free';
export type PlanFlowStep = 'downgrade' | 'buyer' | 'offer' | 'invoice';

/** The plan of a paid period (active or in grace), or null (trial, free, no subscription). */
export function paidPlanCode(entitlements: BillingEntitlements | null | undefined): string | null {
    const sub = entitlements?.subscription;
    if (!sub) return null;
    return sub.status === 'active' || sub.status === 'past_due' ? sub.plan_code : null;
}

/** The plan price for a cycle in whole som. */
export function planPrice(plan: Pick<BillingCatalogPlan, 'price_month_som' | 'price_year_som'>, cycle: BillingCycle): number {
    return cycle === 'year' ? plan.price_year_som : plan.price_month_som;
}

/** Whole months the year price gives for free («2 месяца в подарок»), 0 when none. */
export function yearSavingMonths(plan: Pick<BillingCatalogPlan, 'price_month_som' | 'price_year_som'>): number {
    if (!plan.price_month_som || !plan.price_year_som) return 0;
    return Math.max(0, Math.round(12 - plan.price_year_som / plan.price_month_som));
}

/** What choosing `code` means for the current subscription. */
export function planChangeKind(plans: readonly BillingCatalogPlan[], entitlements: BillingEntitlements | null | undefined, code: string): PlanChangeKind {
    const target = plans.find(plan => plan.code === code);
    if (target && target.price_month_som === 0) return 'free';
    const paid = paidPlanCode(entitlements);
    if (!paid) return 'new';
    if (paid === code) return 'renewal';
    const current = plans.find(plan => plan.code === paid);
    if (!current || !target) return 'new';
    return target.price_month_som < current.price_month_som ? 'downgrade' : 'upgrade';
}

/** Buyer details are complete when the subscription has a 14-digit INN, a name and an address. */
export function hasBuyerDetails(entitlements: BillingEntitlements | null | undefined): boolean {
    const buyer = entitlements?.subscription?.buyer;
    return Boolean(buyer?.legal_name && buyer?.address && buyer?.inn && /^\d{14}$/.test(buyer.inn));
}

/** The first step of the flow for a plan. */
export function firstPlanFlowStep(overview: Pick<BillingOverview, 'plans' | 'entitlements'>, code: string): PlanFlowStep {
    if (planChangeKind(overview.plans, overview.entitlements, code) === 'downgrade') return 'downgrade';
    return hasBuyerDetails(overview.entitlements) ? 'offer' : 'buyer';
}

export type BuyerValues = { legal_name: string; inn: string; address: string };
export type BuyerErrors = Partial<Record<keyof BuyerValues, string>>;

/** The buyer form rules of POST /api/dashboard/billing/buyer (problems as dictionary keys). */
export function validateBuyer(values: BuyerValues): BuyerErrors {
    const errors: BuyerErrors = {};
    const name = values.legal_name.trim();
    const address = values.address.trim();
    if (name.length < 2 || name.length > 300) errors.legal_name = 'billing.buyer.error.legalName';
    if (!/^\d{14}$/.test(values.inn.trim())) errors.inn = 'billing.buyer.error.inn';
    if (address.length < 5 || address.length > 500) errors.address = 'billing.buyer.error.address';
    return errors;
}

/** Payment instructions from an invoice's seller snapshot (as the server builds them). */
export function instructionsFromSeller(seller: BillingSeller | null | undefined): PaymentInstructions {
    const s = (seller ?? {}) as Record<string, unknown>;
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
