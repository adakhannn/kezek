import { effectiveAiQuota, PLAN_CATALOG_COLUMNS, publicPlanRow } from '@/lib/billing/aiPlanQuotas';
import type { BillingCatalogPlan } from '@/lib/billing/billingTypes';
import { logWarn } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * The public plan catalog for /pricing: the rows of billing_plans marked is_public and the public
 * terms of billing_settings. Both tables are service-role only (RLS), but these columns are the
 * published price list, so no caller check is needed; seller details, offer acceptances and
 * everything else stay unread. Null when the catalog cannot be read (the page says so).
 */
export type PublicPlanCatalog = {
    plans: BillingCatalogPlan[];
    launched: boolean;
    trialDays: number;
    graceDays: number;
    launchTrialDays: number;
    tax: { mode: string; vat_percent: number | null; sales_tax_percent: number | null };
    /**
     * AI quotas outside the plan values, as the assistants enforce them (20261230090000, 20261231100000): before
     * launch every business gets the prelaunch values; a trial runs on «Салон», so it gets the smaller of Salon's
     * quota and the trial value. Questions to «Помощник» and client chat messages a month; 0 = not included (a quota
     * or a cost cap of 0). The dollar cost caps are read only to decide that and are never returned.
     */
    ai: { prelaunch: AiQuotas; trial: AiQuotas };
};

export type AiQuotas = { assistant: number; clientAssistant: number };

const SETTINGS_COLUMNS = 'launched_at,trial_days,grace_days,launch_trial_days,tax_profile,assistant_prelaunch_quota,assistant_trial_quota,client_assistant_prelaunch_quota,client_assistant_trial_quota,assistant_prelaunch_cost_cap_micro_usd,assistant_trial_cost_cap_micro_usd,client_assistant_prelaunch_cost_cap_micro_usd,client_assistant_trial_cost_cap_micro_usd';

/** The plan every trial runs on (billing_tariffs: approval trial and launch trial are «Салон»). */
const TRIAL_PLAN_CODE = 'salon';

export async function readPublicPlanCatalog(): Promise<PublicPlanCatalog | null> {
    try {
        const admin = getServiceClient();
        const [plans, settings] = await Promise.all([
            admin.from('billing_plans')
                .select(PLAN_CATALOG_COLUMNS)
                .eq('is_public', true)
                .order('sort'),
            admin.from('billing_settings').select(SETTINGS_COLUMNS).eq('id', true).maybeSingle(),
        ]);
        if (plans.error || settings.error) {
            logWarn('PublicPlanCatalog', 'Plan catalog could not be read', { error: plans.error ?? settings.error });
            return null;
        }
        const tax = (settings.data?.tax_profile ?? {}) as Record<string, unknown>;
        const publicPlans = (plans.data ?? []).map(row => publicPlanRow(row as Parameters<typeof publicPlanRow>[0]));
        const s = settings.data;
        const trialPlan = publicPlans.find(plan => plan.code === TRIAL_PLAN_CODE);
        const trialBound = (quota: number, planQuota: number | undefined) => (planQuota === undefined ? quota : Math.min(quota, planQuota));
        return {
            plans: publicPlans,
            launched: Boolean(settings.data?.launched_at),
            trialDays: settings.data?.trial_days ?? 14,
            graceDays: settings.data?.grace_days ?? 7,
            launchTrialDays: settings.data?.launch_trial_days ?? 90,
            tax: {
                mode: typeof tax.mode === 'string' ? tax.mode : 'none',
                vat_percent: typeof tax.vat_percent === 'number' ? tax.vat_percent : null,
                sales_tax_percent: typeof tax.sales_tax_percent === 'number' ? tax.sales_tax_percent : null,
            },
            ai: {
                prelaunch: {
                    assistant: effectiveAiQuota(s?.assistant_prelaunch_quota, s?.assistant_prelaunch_cost_cap_micro_usd),
                    clientAssistant: effectiveAiQuota(s?.client_assistant_prelaunch_quota, s?.client_assistant_prelaunch_cost_cap_micro_usd),
                },
                trial: {
                    assistant: trialBound(effectiveAiQuota(s?.assistant_trial_quota, s?.assistant_trial_cost_cap_micro_usd), trialPlan?.assistant_monthly_quota),
                    clientAssistant: trialBound(
                        effectiveAiQuota(s?.client_assistant_trial_quota, s?.client_assistant_trial_cost_cap_micro_usd),
                        trialPlan?.client_assistant_monthly_quota,
                    ),
                },
            },
        };
    } catch (error) {
        logWarn('PublicPlanCatalog', 'Plan catalog could not be read', { error });
        return null;
    }
}
