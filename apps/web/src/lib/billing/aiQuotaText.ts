import { formatCount } from '@/lib/billing/billingFormat';
import type { BillingCatalogPlan } from '@/lib/billing/billingTypes';
import { bookingCountForm } from '@/lib/bookingCountForm';

/*
 * Customer copy of the plan limits and the two AI quotas (billing_plans; docs/billing/TARIFFS.md §2). Shared by the
 * plan cards, the plan choice, /pricing and the usage card; no React, so server pages can call it too. Only counts,
 * formatted as the money is («1 000», en «1,000»): the dollar cost caps are internal.
 */

type T = (key: string, fallback?: string) => string;
type Locale = 'ru' | 'ky' | 'en';

/** «100 вопросов» / «1 000 сообщений»: an AI quota with its noun in the right plural form. */
export function aiCountText(kind: 'questions' | 'messages', count: number, t: T, locale: Locale): string {
    return t(`billing.count.${kind}.${bookingCountForm(count, locale)}`).replace('{count}', formatCount(count, locale));
}

/**
 * The two AI lines of a plan (billing_plans.assistant_monthly_quota, client_assistant_monthly_quota, effective: a cost
 * cap of 0 arrives as 0): «ИИ-помощник: 100 вопросов в месяц», «Чат-запись для клиентов: не входит» when it is 0.
 * A plan row without the column (an old API answer) has no AI lines.
 */
export function aiPlanLines(plan: Partial<Pick<BillingCatalogPlan, 'assistant_monthly_quota' | 'client_assistant_monthly_quota'>>, t: T, locale: Locale): string[] {
    const lines: string[] = [];
    const assistant = plan.assistant_monthly_quota;
    if (typeof assistant === 'number') {
        lines.push(assistant > 0
            ? t('billing.plans.assistant').replace('{value}', aiCountText('questions', assistant, t, locale))
            : t('billing.plans.noAssistant'));
    }
    const chat = plan.client_assistant_monthly_quota;
    if (typeof chat === 'number') {
        lines.push(chat > 0
            ? t('billing.plans.clientChat').replace('{value}', aiCountText('messages', chat, t, locale))
            : t('billing.plans.noClientChat'));
    }
    return lines;
}

/** «до 5» / «без лимита» */
export function limitText(value: number | null | undefined, t: T, locale: Locale): string {
    return value === null || value === undefined
        ? t('billing.limit.unlimited')
        : t('billing.limit.upTo').replace('{count}', formatCount(value, locale));
}

/**
 * Everything a plan includes by count, in the order of the tariff table: masters, branches, WhatsApp, the two AI
 * features, and the weekly digest (every plan, docs/digest/WEEKLY_DIGEST.md). The plan cards and the plan choice show the
 * same lines (as the app's plan card and choose screen).
 */
export function planLimitLines(
    plan: Pick<BillingCatalogPlan, 'max_active_staff' | 'max_branches' | 'whatsapp_monthly_quota'>
        & Partial<Pick<BillingCatalogPlan, 'assistant_monthly_quota' | 'client_assistant_monthly_quota'>>,
    t: T,
    locale: Locale,
): string[] {
    return [
        t('billing.plans.staff').replace('{value}', limitText(plan.max_active_staff, t, locale)),
        t('billing.plans.branches').replace('{value}', limitText(plan.max_branches, t, locale)),
        plan.whatsapp_monthly_quota > 0
            ? t('billing.plans.whatsapp').replace('{count}', formatCount(plan.whatsapp_monthly_quota, locale))
            : t('billing.plans.noWhatsapp'),
        ...aiPlanLines(plan, t, locale),
        t('billing.plans.weeklyDigest'),
    ];
}
