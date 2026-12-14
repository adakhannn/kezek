import type { BillingCatalogPlan } from '@/lib/billing/billingTypes';
import { bookingCountForm } from '@/lib/bookingCountForm';

/*
 * Customer copy of the two AI quotas (billing_plans.assistant_monthly_quota, client_assistant_monthly_quota;
 * docs/billing/TARIFFS.md §2). Shared by the plan cards, /pricing and the usage card; no React, so server pages
 * can call it too. Only question and message counts: the dollar cost caps are internal.
 */

type T = (key: string, fallback?: string) => string;
type Locale = 'ru' | 'ky' | 'en';

/** «100 вопросов» / «1 000 сообщений»: an AI quota with its noun in the right plural form. */
export function aiCountText(kind: 'questions' | 'messages', count: number, t: T, locale: Locale): string {
    return t(`billing.count.${kind}.${bookingCountForm(count, locale)}`).replace('{count}', String(count));
}

/**
 * The two AI lines of a plan (billing_plans.assistant_monthly_quota, client_assistant_monthly_quota):
 * «ИИ-помощник: 100 вопросов в месяц», «Чат-запись для клиентов: не входит» when the quota is 0.
 * A plan row without the column (an old API answer) has no AI lines.
 */
export function aiPlanLines(plan: Partial<Pick<BillingCatalogPlan, 'assistant_monthly_quota' | 'client_assistant_monthly_quota'>>, t: T, locale: Locale): string[] {
    const lines: string[] = [];
    const assistant = plan.assistant_monthly_quota;
    if (typeof assistant === 'number') {
        lines.push(assistant > 0
            ? t('billing.plans.assistant', 'ИИ-помощник: {value} в месяц').replace('{value}', aiCountText('questions', assistant, t, locale))
            : t('billing.plans.noAssistant', 'ИИ-помощник: не входит'));
    }
    const chat = plan.client_assistant_monthly_quota;
    if (typeof chat === 'number') {
        lines.push(chat > 0
            ? t('billing.plans.clientChat', 'Чат-запись для клиентов: {value} в месяц').replace('{value}', aiCountText('messages', chat, t, locale))
            : t('billing.plans.noClientChat', 'Чат-запись для клиентов: не входит'));
    }
    return lines;
}
