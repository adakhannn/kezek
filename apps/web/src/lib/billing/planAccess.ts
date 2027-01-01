import type { NextResponse } from 'next/server';

import { serverBillingRu } from '@/app/_components/i18n/dictionaries/serverBilling.ru';
import { createErrorResponse } from '@/lib/apiErrorHandler';
import { logWarn } from '@/lib/log';
import type { DbRpcClient } from '@/lib/supabaseTypes';

/**
 * What a plan allows, as public.business_plan_access returns it (service role). Before tariffs are
 * launched every limit is null (unlimited) and every feature is present: nothing is enforced.
 */
export type PlanFeature = 'finance' | 'promotions' | 'analytics_full' | 'visit_packages' | 'gift_certificates' | 'branch_analytics' | 'priority_support';

export type PlanAccess = {
    launched: boolean;
    plan_code: string | null;
    status: 'trialing' | 'active' | 'past_due' | 'free' | null;
    features: PlanFeature[];
    limits: { active_staff: number | null; branches: number | null; whatsapp_monthly: number | null };
};

/** The cheapest plan with each paid feature (docs/billing/TARIFFS.md §2). */
export const FEATURE_MIN_PLAN: Record<PlanFeature, string> = {
    finance: 'studio',
    promotions: 'studio',
    analytics_full: 'studio',
    visit_packages: 'salon',
    gift_certificates: 'salon',
    branch_analytics: 'salon',
    priority_support: 'network',
};

const FEATURE_MESSAGES: Partial<Record<PlanFeature, string>> = {
    finance: serverBillingRu['server.billing.featureFinance'],
    promotions: serverBillingRu['server.billing.featurePromotions'],
    visit_packages: serverBillingRu['server.billing.featureVisitPackages'],
    gift_certificates: serverBillingRu['server.billing.featureGiftCertificates'],
};

/** The plan access of a business, or null when it cannot be read (the caller decides; never throws). */
export async function readPlanAccess(admin: DbRpcClient, bizId: string): Promise<PlanAccess | null> {
    try {
        const { data, error } = await admin.rpc('business_plan_access', { p_biz: bizId });
        if (error || !data || typeof data !== 'object') {
            logWarn('PlanAccess', 'Plan access could not be read', { bizId, error });
            return null;
        }
        return data as unknown as PlanAccess;
    } catch (error) {
        logWarn('PlanAccess', 'Plan access could not be read', { bizId, error });
        return null;
    }
}

/**
 * WhatsApp messages the business may still send this calendar month (its time zone): before launch out of
 * billing_settings.whatsapp_prelaunch_quota (20261231920000), then out of its plan. Null for no limit: an
 * unlimited plan, or the allowance cannot be read (logged; WhatsApp is not blocked by a database hiccup).
 * Only the WhatsApp channel depends on it.
 */
export async function readWhatsAppAllowance(admin: DbRpcClient, bizId: string): Promise<number | null> {
    try {
        const { data, error } = await admin.rpc('business_whatsapp_allowance', { p_biz: bizId });
        if (error) {
            logWarn('PlanAccess', 'WhatsApp allowance could not be read', { bizId, error });
            return null;
        }
        return typeof data === 'number' ? data : null;
    } catch (error) {
        logWarn('PlanAccess', 'WhatsApp allowance could not be read', { bizId, error });
        return null;
    }
}

/**
 * The 403 answer when the current plan of the business lacks `feature`, else null. A creation command
 * calls it before writing; reads never do. If the plan cannot be read the command proceeds (logged):
 * a database hiccup must not block a salon, and before launch nothing is limited anyway.
 * Body: { ok:false, error:'plan_feature_required', message, details:{ feature, required_plan, plan } }.
 */
export async function planFeatureDenial(admin: DbRpcClient, bizId: string, feature: PlanFeature): Promise<NextResponse | null> {
    const access = await readPlanAccess(admin, bizId);
    if (!access || !access.launched || access.features.includes(feature)) return null;
    return createErrorResponse('plan_feature_required', FEATURE_MESSAGES[feature] ?? FEATURE_MESSAGES.finance, {
        feature,
        required_plan: FEATURE_MIN_PLAN[feature],
        plan: access.plan_code,
    }, 403);
}

/** The compact limits block added to the staff and branch payloads (`planLimits`) for the app. */
export function planLimitsPayload(access: PlanAccess | null) {
    if (!access) return null;
    return {
        launched: access.launched,
        plan_code: access.plan_code,
        status: access.status,
        active_staff: access.limits.active_staff,
        branches: access.limits.branches,
        whatsapp_monthly: access.limits.whatsapp_monthly,
    };
}
