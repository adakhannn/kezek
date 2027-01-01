/**
 * Shapes of the tariff API answers as the web pages read them (docs/api/BUSINESS_WORKFLOWS.md
 * «Тариф и оплата», docs/api/ADMIN_API.md «Тарифы (биллинг)»). Client-safe: no server imports.
 * Money: `*_tyiyn` are integer tyiyn (1 som = 100 tyiyn); plan prices `price_*_som` are whole som.
 */

export type BillingStatus = 'trialing' | 'active' | 'past_due' | 'free';
export type BillingCycle = 'month' | 'year';
export type BillingFeature = 'finance' | 'promotions' | 'analytics_full' | 'visit_packages' | 'gift_certificates' | 'branch_analytics' | 'priority_support';

export type BillingPlanName = { code: string; name_ru: string; name_ky: string; name_en: string };

export type BillingCatalogPlan = BillingPlanName & {
    price_month_som: number;
    price_year_som: number;
    max_active_staff: number | null;
    max_branches: number;
    whatsapp_monthly_quota: number;
    /** Questions to the AI assistant «Помощник» per calendar month (0 = not included; absent while «Помощник» is off for everyone). */
    assistant_monthly_quota?: number;
    /** Client messages of «Чат-запись для клиентов» per calendar month (0 = not included). */
    client_assistant_monthly_quota: number;
    features: string[];
    sort: number;
    is_public?: boolean;
};

/** A plan as the super-admin edits it: the catalog plus the platform-internal AI cost caps (micro-USD, never shown to customers). */
export type AdminBillingPlan = BillingCatalogPlan & {
    assistant_monthly_cost_cap_micro_usd?: number;
    client_assistant_monthly_cost_cap_micro_usd?: number;
};

export type BillingBuyer = { legal_name?: string; inn?: string; address?: string };

export type BillingSubscription = {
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
    buyer: BillingBuyer | null;
};

export type BillingEntitlements = {
    launched: boolean;
    plan: BillingPlanName | null;
    status: BillingStatus | null;
    subscription: BillingSubscription | null;
    /**
     * The AI quotas are the effective ones (prelaunch, trial or plan values, 20261231110000); they are absent
     * while that migration is not applied, and the screens then leave the AI rows out.
     */
    limits: {
        active_staff: number | null;
        branches: number | null;
        whatsapp_monthly: number | null;
        assistant_monthly?: number;
        client_assistant_monthly?: number;
    };
    usage: {
        active_staff: number;
        branches: number;
        whatsapp_this_month: number;
        assistant_this_month?: number;
        client_assistant_this_month?: number;
    };
    over_limit: { active_staff: boolean; branches: boolean };
    features: string[];
    /**
     * Whether each AI feature answers now, decided as its reserve function decides, without amounts: off (quota or cost
     * cap 0), quota (used up), cost_cap (the month's spending limit reached), ok. Absent before 20261231110000.
     */
    ai_state?: { assistant: BillingAiState; client_assistant: BillingAiState };
    /** When the month's AI limits renew (the next month start in the business time zone). */
    ai_resets_at?: string | null;
};

export type BillingAiState = 'ok' | 'quota' | 'cost_cap' | 'off';

export type BillingTaxLine = {
    mode: 'none' | 'vat_included';
    vat_percent?: number;
    sales_tax_percent?: number;
    vat_tyiyn?: number;
    sales_tax_tyiyn?: number;
    effective_from?: string | null;
};

export type BillingInvoiceStatus = 'issued' | 'paid' | 'void';
export type BillingPeriodKind = 'new' | 'renewal' | 'upgrade';

export type BillingInvoiceSummary = {
    id: string;
    number: string;
    plan_code: string;
    billing_cycle: BillingCycle;
    period_kind: BillingPeriodKind;
    period_start: string | null;
    period_end: string | null;
    price_tyiyn: number;
    discount_tyiyn: number;
    total_tyiyn: number;
    tax_line: BillingTaxLine | null;
    promo_code: string | null;
    status: BillingInvoiceStatus;
    issued_at: string;
    due_at: string | null;
    paid_at: string | null;
    void_reason: string | null;
    has_pending_payment?: boolean;
};

export type BillingSeller = {
    name?: string | null;
    inn?: string | null;
    address?: string | null;
    bank_name?: string | null;
    bik?: string | null;
    account?: string | null;
    qr_payload?: string | null;
    qr_image_url?: string | null;
    phone?: string | null;
    email?: string | null;
};

export type BillingInvoiceFull = BillingInvoiceSummary & {
    biz_id?: string;
    seller: BillingSeller | null;
    buyer: BillingBuyer | null;
    offer_version: string | null;
    esf_number?: string | null;
};

export type BillingPaymentStatus = 'pending' | 'confirmed' | 'rejected';
export type BillingPaymentMethod = 'qr' | 'bank_transfer' | 'card';

export type BillingPayment = {
    id: string;
    invoice_id: string;
    method: BillingPaymentMethod;
    amount_tyiyn: number;
    paid_on: string;
    bank_reference: string | null;
    payer_name: string | null;
    status: BillingPaymentStatus;
    reject_reason: string | null;
    reported_at: string;
    confirmed_at: string | null;
    rejected_at: string | null;
    has_receipt?: boolean;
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

export type BillingRole = 'owner' | 'manager' | 'super_admin';

export type BillingOverview = {
    launched: boolean;
    role: BillingRole;
    can_manage: boolean;
    can_cancel_renewal: boolean;
    can_report_payment: boolean;
    entitlements: BillingEntitlements | null;
    plans: BillingCatalogPlan[];
    offer: {
        version: string | null;
        url: string | null;
        tariff_rules_url: string | null;
        accepted: boolean;
        accepted_at: string | null;
        accepted_by_me: boolean;
    };
    tax_profile: { mode: 'none' | 'vat_included' | string; vat_percent: number | null; sales_tax_percent: number | null };
    terms: { grace_days: number | null; trial_days: number | null; renewal_notice_days: number | null; refund_days: number };
    open_invoices: BillingInvoiceSummary[];
    invoices: BillingInvoiceSummary[];
    payments: BillingPayment[];
    payment_instructions: PaymentInstructions | null;
    /** Who takes online bookings when there are more active masters than the plan allows; null otherwise. */
    online_staff?: { limit: number; staff: Array<{ id: string; full_name: string; pinned: boolean; online: boolean }> } | null;
};

export type BillingInvoiceDetail = {
    invoice: BillingInvoiceFull;
    plan: BillingPlanName | null;
    payments: BillingPayment[];
    payment_instructions: PaymentInstructions | null;
};
