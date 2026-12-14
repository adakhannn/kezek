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
     * AI quotas outside the plan values: before launch every business gets the prelaunch values, during a trial
     * the smaller of the plan and the trial value (20261230090000, 20261231100000). Questions to «Помощник» and
     * client chat messages a month. The dollar cost caps are internal and never read here.
     */
    ai: { prelaunch: AiQuotas; trial: AiQuotas };
};

export type AiQuotas = { assistant: number; clientAssistant: number };

const SETTINGS_COLUMNS = 'launched_at,trial_days,grace_days,launch_trial_days,tax_profile,assistant_prelaunch_quota,assistant_trial_quota,client_assistant_prelaunch_quota,client_assistant_trial_quota';

export async function readPublicPlanCatalog(): Promise<PublicPlanCatalog | null> {
    try {
        const admin = getServiceClient();
        const [plans, settings] = await Promise.all([
            admin.from('billing_plans')
                .select('code,name_ru,name_ky,name_en,price_month_som,price_year_som,max_active_staff,max_branches,whatsapp_monthly_quota,assistant_monthly_quota,client_assistant_monthly_quota,features,sort')
                .eq('is_public', true)
                .order('sort'),
            admin.from('billing_settings').select(SETTINGS_COLUMNS).eq('id', true).maybeSingle(),
        ]);
        if (plans.error || settings.error) {
            logWarn('PublicPlanCatalog', 'Plan catalog could not be read', { error: plans.error ?? settings.error });
            return null;
        }
        const tax = (settings.data?.tax_profile ?? {}) as Record<string, unknown>;
        return {
            plans: (plans.data ?? []) as BillingCatalogPlan[],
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
                    assistant: settings.data?.assistant_prelaunch_quota ?? 0,
                    clientAssistant: settings.data?.client_assistant_prelaunch_quota ?? 0,
                },
                trial: {
                    assistant: settings.data?.assistant_trial_quota ?? 0,
                    clientAssistant: settings.data?.client_assistant_trial_quota ?? 0,
                },
            },
        };
    } catch (error) {
        logWarn('PublicPlanCatalog', 'Plan catalog could not be read', { error });
        return null;
    }
}
