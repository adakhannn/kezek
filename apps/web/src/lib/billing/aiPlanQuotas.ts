import { cabinetAssistantEnabled } from '@/lib/assistant/assistantConfig';
import type { BillingCatalogPlan } from '@/lib/billing/billingTypes';

/*
 * Server side of the AI quotas customers see (billing_plans, billing_settings; docs/billing/TARIFFS.md §2, §9). The
 * assistants refuse every request when the quota or the cost cap is 0 (20261230090000, 20261231100000), so a feature
 * whose cap is 0 is shown as «не входит»: the caps are read here and turned into an effective quota, and they never
 * leave the server.
 */

/** The billing_plans columns the catalogs read: the public ones plus the two internal caps. */
export const PLAN_CATALOG_COLUMNS = 'code,name_ru,name_ky,name_en,price_month_som,price_year_som,max_active_staff,max_branches,whatsapp_monthly_quota,assistant_monthly_quota,client_assistant_monthly_quota,assistant_monthly_cost_cap_micro_usd,client_assistant_monthly_cost_cap_micro_usd,features,sort';

type PlanRowWithCaps = Omit<BillingCatalogPlan, 'assistant_monthly_quota' | 'client_assistant_monthly_quota'> & {
    assistant_monthly_quota?: number | null;
    client_assistant_monthly_quota?: number | null;
    assistant_monthly_cost_cap_micro_usd?: number | null;
    client_assistant_monthly_cost_cap_micro_usd?: number | null;
};

/** The quota a customer gets: 0 when the quota or its cost cap is 0 (or unknown). */
export function effectiveAiQuota(quota: number | null | undefined, costCap: number | null | undefined): number {
    const value = typeof quota === 'number' && Number.isFinite(quota) ? Math.max(0, quota) : 0;
    return typeof costCap === 'number' && costCap > 0 ? value : 0;
}

/**
 * A catalog row as the customer sees it: effective AI quotas, no cost caps. While «Помощник» is off for the whole
 * deployment its quota is left out, and the site and the app show no line about it.
 */
export function publicPlanRow(row: PlanRowWithCaps): BillingCatalogPlan {
    const {
        assistant_monthly_quota: assistantQuota,
        assistant_monthly_cost_cap_micro_usd: assistantCap,
        client_assistant_monthly_cost_cap_micro_usd: clientCap,
        ...plan
    } = row;
    return {
        ...plan,
        ...(cabinetAssistantEnabled() ? { assistant_monthly_quota: effectiveAiQuota(assistantQuota, assistantCap) } : {}),
        client_assistant_monthly_quota: effectiveAiQuota(row.client_assistant_monthly_quota, clientCap),
    };
}

/** business_entitlements as the owner sees it: without the usage of «Помощник» while it is off for the deployment. */
export function publicEntitlements<T>(entitlements: T): T {
    const ent = entitlements as { limits?: Record<string, unknown> } | null;
    if (cabinetAssistantEnabled() || !ent?.limits || !('assistant_monthly' in ent.limits)) return entitlements;
    const { assistant_monthly: _hidden, ...limits } = ent.limits;
    return { ...ent, limits } as T;
}
