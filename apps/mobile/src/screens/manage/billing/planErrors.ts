import { useCallback } from 'react';
import { useNavigation } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { useConfirm } from '../../../contexts/ConfirmContext';
import { useLanguage, type Translate } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import type { ManageRouteParams } from '../manageMenu';
import { billingKeys, featureLabel, fetchBillingOverview, planLabel, type PlanFeature } from './billingData';

/*
 * Refusals of the plan in other commands (docs/api/BUSINESS_WORKFLOWS.md «Тариф и оплата»):
 * - 409 `plan_limit`, details { code: STAFF_LIMIT_REACHED, active, limit, plan, upgrade_to } — a master
 *   would be activated over the plan's limit (create, invite, «Я сам мастер», restore, edit, approve);
 * - 403 `plan_feature_required`, details { feature, required_plan, plan } — promotions, visit
 *   packages and their sale, closed shift hours on a plan without the section.
 * One message and one way to the «Тариф» screen for every screen.
 */

export type PlanRefusal =
    | { kind: 'staff_limit'; limit: number | null; plan: string | null; upgradeTo: string | null }
    | { kind: 'feature'; feature: string | null; requiredPlan: string | null; plan: string | null };

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** The API answer kept by ApiError.details (or a command error's details). */
function answerOf(error: unknown): { error?: unknown; details?: unknown } | null {
    if (!error || typeof error !== 'object') return null;
    const details = (error as { details?: unknown }).details;
    return details && typeof details === 'object' ? (details as { error?: unknown; details?: unknown }) : null;
}

/** The plan refusal carried by an API error, or null for any other error. */
export function planRefusal(error: unknown): PlanRefusal | null {
    const answer = answerOf(error);
    if (!answer) return null;
    const details = (answer.details && typeof answer.details === 'object' ? answer.details : {}) as Record<string, unknown>;
    if (answer.error === 'plan_limit' || details.code === 'STAFF_LIMIT_REACHED') {
        return { kind: 'staff_limit', limit: count(details.limit), plan: text(details.plan), upgradeTo: text(details.upgrade_to) };
    }
    if (answer.error === 'plan_feature_required') {
        return { kind: 'feature', feature: text(details.feature), requiredPlan: text(details.required_plan), plan: text(details.plan) };
    }
    return null;
}

/** The localized text of a plan refusal. */
export function planRefusalMessage(refusal: PlanRefusal, t: Translate): string {
    if (refusal.kind === 'staff_limit') {
        const params = { plan: planLabel(refusal.plan, t), limit: refusal.limit ?? '—', next: planLabel(refusal.upgradeTo, t) };
        if (refusal.plan && refusal.upgradeTo) return t('billing.limit.staffUpgrade', params);
        if (refusal.plan) return t('billing.limit.staff', params);
        return t('billing.limit.staffGeneric');
    }
    const feature = featureLabel(refusal.feature, t);
    if (!feature) return t('billing.limit.featureUnknown');
    return refusal.requiredPlan
        ? t('billing.limit.feature', { feature, plan: planLabel(refusal.requiredPlan, t) })
        : t('billing.limit.featureGeneric', { feature });
}

/** The localized text of a plan refusal, or null when the error is something else. */
export function planErrorMessage(error: unknown, t: Translate): string | null {
    const refusal = planRefusal(error);
    return refusal ? planRefusalMessage(refusal, t) : null;
}

type Navigation = NativeStackNavigationProp<RootStackParamList>;

/*
 * The helper lives in sections that are also rendered on their own (a modal, a card section): outside
 * a navigator or a ConfirmProvider the hooks throw. Both are called on every render, in the same order,
 * so catching keeps the hook order stable; without them the caller shows its usual message.
 */
function useOptionalNavigation(): Navigation | null {
    try {
        return useNavigation<Navigation>();
    } catch {
        return null;
    }
}

function useOptionalConfirm(): ReturnType<typeof useConfirm>['confirm'] | null {
    try {
        return useConfirm().confirm;
    } catch {
        return null;
    }
}

/**
 * For a management screen: `handle(error)` shows a plan refusal in a dialog whose button opens the
 * «Тариф» screen, and answers true; any other error answers false (the caller shows it as before).
 */
export function usePlanErrorPrompt(params: ManageRouteParams) {
    const navigation = useOptionalNavigation();
    const confirm = useOptionalConfirm();
    const { t } = useLanguage();
    const { bizId, bizName, tz } = params;
    return useCallback((error: unknown): boolean => {
        const refusal = planRefusal(error);
        if (!refusal || !confirm) return false;
        void Promise.resolve(confirm({
            title: t(refusal.kind === 'staff_limit' ? 'billing.limit.staffTitle' : 'billing.limit.featureTitle'),
            message: planRefusalMessage(refusal, t),
            confirmLabel: t('billing.limit.openPlan'),
            cancelLabel: t('billing.limit.close'),
        })).then((open) => {
            if (open && navigation) navigation.navigate('ManageBilling', { bizId, bizName, tz: tz ?? null });
        });
        return true;
    }, [bizId, bizName, confirm, navigation, t, tz]);
}

/**
 * For a button that opens a paid-only form (create a promotion, a visit package, sell a package):
 * `guard(feature)` shows the plan dialog at once and answers true when tariffs are launched and the
 * current plan lacks the section, so the owner does not fill a form the server will refuse. While the
 * plan is unknown (loading, an error) it answers false and the server's refusal still covers the save.
 */
export function usePlanFeatureGate(params: ManageRouteParams) {
    const prompt = usePlanErrorPrompt(params);
    const overview = useQuery({
        queryKey: billingKeys.overview(params.bizId),
        queryFn: () => fetchBillingOverview(params.bizId),
        staleTime: 60_000,
        retry: false,
    });
    const data = overview.data;
    return useCallback((feature: PlanFeature): boolean => {
        const entitlements = data?.entitlements;
        if (!entitlements?.launched || entitlements.features.includes(feature)) return false;
        const requiredPlan = data?.plans.find((plan) => plan.features.includes(feature))?.code ?? null;
        return prompt({ details: { error: 'plan_feature_required', details: { feature, required_plan: requiredPlan, plan: entitlements.plan?.code ?? null } } });
    }, [data, prompt]);
}
