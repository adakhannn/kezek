import type { BillingCatalogPlan, BillingOverview } from '@/lib/billing/billingTypes';

/** Test data of the «Тариф и оплата» page (the GET /api/dashboard/billing shape). */
const AI_QUOTAS: Record<string, [number, number]> = { start: [10, 0], studio: [100, 200], salon: [300, 1000] };
const plan = (code: string, name: string, month: number, year: number, staff: number | null, features: string[]): BillingCatalogPlan => ({
    code, name_ru: name, name_ky: name, name_en: name, price_month_som: month, price_year_som: year,
    max_active_staff: staff, max_branches: code === 'network' ? 5 : code === 'salon' ? 3 : 1,
    whatsapp_monthly_quota: month ? 150 : 0,
    // The AI quotas of 20261230090000 / 20261231100000 (start 10 / 0, studio 100 / 200, salon 300 / 1000).
    assistant_monthly_quota: AI_QUOTAS[code]?.[0] ?? 0,
    client_assistant_monthly_quota: AI_QUOTAS[code]?.[1] ?? 0,
    features, sort: month,
});

export const FIXTURE_PLANS: BillingCatalogPlan[] = [
    plan('start', 'Старт', 0, 0, 2, []),
    plan('studio', 'Студия', 990, 9900, 5, ['finance', 'promotions', 'analytics_full']),
    plan('salon', 'Салон', 2490, 24900, 12, ['finance', 'promotions', 'analytics_full', 'visit_packages', 'gift_certificates', 'branch_analytics']),
];

export function billingOverviewFixture(patch: Partial<BillingOverview> = {}): BillingOverview {
    return {
        launched: true,
        role: 'owner',
        can_manage: true,
        can_cancel_renewal: true,
        can_report_payment: true,
        entitlements: {
            launched: true,
            plan: { code: 'start', name_ru: 'Старт', name_ky: 'Старт', name_en: 'Start' },
            status: 'free',
            subscription: {
                plan_code: 'start', status: 'free', billing_cycle: null, trial_ends_at: null, current_period_start: null,
                current_period_end: null, grace_ends_at: null, pending_plan_code: null, cancel_at_period_end: false,
                price_locked_until: null, promo_code: null, buyer: null,
            },
            limits: { active_staff: 2, branches: 1, whatsapp_monthly: 0, assistant_monthly: 10, client_assistant_monthly: 0 },
            usage: { active_staff: 3, branches: 1, whatsapp_this_month: 0, assistant_this_month: 4, client_assistant_this_month: 0 },
            over_limit: { active_staff: true, branches: false },
            features: [],
        },
        plans: FIXTURE_PLANS,
        offer: { version: 'v1', url: 'https://kelchi.kg/legal/business-offer', tariff_rules_url: 'https://kelchi.kg/legal/tariff-rules', accepted: false, accepted_at: null, accepted_by_me: false },
        tax_profile: { mode: 'none', vat_percent: null, sales_tax_percent: null },
        terms: { grace_days: 7, trial_days: 14, renewal_notice_days: 7, refund_days: 14 },
        open_invoices: [],
        invoices: [],
        payments: [],
        payment_instructions: null,
        ...patch,
    };
}
