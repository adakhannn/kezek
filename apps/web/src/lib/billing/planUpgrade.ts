/**
 * Upgrade prompts where a tariff limit stops an action (client-safe, TARIFFS §4): 409 `plan_limit`
 * (an active master over the plan's limit) and 403 `plan_feature_required` (a paid section on a
 * plan without it). Forms read the answer body with planUpgradeFromPayload and show
 * <PlanUpgradeNotice> with a link to /dashboard/billing instead of a bare error.
 */

export type Translate = (key: string, fallback?: string) => string;

export type PlanUpgradeInfo =
    | { kind: 'staff_limit'; limit: number | null; active: number | null; plan: string | null; upgradeTo: string | null }
    | { kind: 'feature'; feature: string | null; requiredPlan: string | null; plan: string | null };

export const BILLING_PAGE_HREF = '/dashboard/billing';

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : null);
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** The upgrade case of an answer body (`{ ok:false, error, details }`), or null for any other answer. */
export function planUpgradeFromPayload(payload: unknown): PlanUpgradeInfo | null {
    const body = asRecord(payload);
    if (!body) return null;
    const errorValue = body.error;
    const error = typeof errorValue === 'string' ? errorValue : text(asRecord(errorValue)?.code);
    const details = asRecord(body.details) ?? asRecord(asRecord(errorValue)?.details) ?? {};
    if (error === 'plan_limit' || details.code === 'STAFF_LIMIT_REACHED') {
        return { kind: 'staff_limit', limit: num(details.limit), active: num(details.active), plan: text(details.plan), upgradeTo: text(details.upgrade_to) };
    }
    if (error === 'plan_feature_required') {
        return { kind: 'feature', feature: text(details.feature), requiredPlan: text(details.required_plan), plan: text(details.plan) };
    }
    return null;
}

const PLAN_NAME_KEYS: Record<string, string> = {
    start: 'billing.plan.start',
    studio: 'billing.plan.studio',
    salon: 'billing.plan.salon',
    network: 'billing.plan.network',
};

/** A catalog plan name by code (the seeded codes; the code itself otherwise). */
export function planLabel(code: string | null | undefined, t: Translate): string {
    if (!code) return '';
    const known = PLAN_NAME_KEYS[code];
    return known ? t(known) : code;
}

const FEATURE_KEYS: Record<string, string> = {
    finance: 'billing.feature.finance',
    promotions: 'billing.feature.promotions',
    analytics_full: 'billing.feature.analyticsFull',
    visit_packages: 'billing.feature.visitPackages',
    gift_certificates: 'billing.feature.giftCertificates',
    branch_analytics: 'billing.feature.branchAnalytics',
    priority_support: 'billing.feature.prioritySupport',
};

/** A paid feature name in the UI language. */
export function featureLabel(feature: string, t: Translate): string {
    const known = FEATURE_KEYS[feature];
    return known ? t(known) : feature;
}

/** The sentence shown with the link to the billing page. */
export function planUpgradeMessage(info: PlanUpgradeInfo, t: Translate): string {
    if (info.kind === 'staff_limit') {
        const base = info.limit != null && info.plan
            ? t('billing.upgrade.staffLimit', 'На тарифе «{plan}» можно до {limit} активных мастеров.')
                .replace('{plan}', planLabel(info.plan, t))
                .replace('{limit}', String(info.limit))
            : t('billing.upgrade.staffLimitGeneric', 'Достигнут лимит активных мастеров вашего тарифа.');
        const next = info.upgradeTo
            ? t('billing.upgrade.staffNext', 'Перейдите на «{plan}» или отключите мастера.').replace('{plan}', planLabel(info.upgradeTo, t))
            : t('billing.upgrade.staffNextGeneric', 'Смените тариф или отключите мастера.');
        return `${base} ${next}`;
    }
    const feature = info.feature ? featureLabel(info.feature, t) : t('billing.upgrade.thisFeature', 'Этот раздел');
    return info.requiredPlan
        ? t('billing.upgrade.feature', '«{feature}» доступно на тарифе «{plan}» и выше.')
            .replace('{feature}', feature)
            .replace('{plan}', planLabel(info.requiredPlan, t))
        : t('billing.upgrade.featureGeneric', '«{feature}» недоступно на вашем тарифе.').replace('{feature}', feature);
}
