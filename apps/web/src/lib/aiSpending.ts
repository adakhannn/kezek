import type { SupabaseClient } from '@supabase/supabase-js';
import { formatInTimeZone } from 'date-fns-tz';
import { z } from 'zod';

import { getRecipient, type AdminClient } from '@/lib/businessRoleApplicationNotificationService';
import { formatDateInText } from '@/lib/kyDateFormat';
import { logError } from '@/lib/log';
import { sendAccountNotice } from '@/lib/notifications/accountNotice';
import { notificationText, type NotificationLocale } from '@/lib/notifications/notificationText';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';
import type { DbClient } from '@/lib/supabaseTypes';

/** Micro-USD: 1 $ = 1 000 000. */
const money = z.number().int().nonnegative();
const spendingSchema = z.object({
    /** The first day of the calendar month in Bishkek. */
    month: z.string().regex(/^\d{4}-\d{2}-01$/),
    client_chat: money,
    home_chat: money,
    cabinet: money,
    weekly_tips: money,
    total: money,
    /** billing_settings.ai_alert_micro_usd; 0 = nobody is told. */
    alert_from: money,
    /** The sum the super administrators have been told of this month. */
    told: money,
});
export type AiSpending = z.infer<typeof spendingSchema>;

/** What the AI has cost in the calendar month of this moment, by what it was spent on (public.ai_spending, migration 20261231920000). */
export async function readAiSpending(admin: Pick<SupabaseClient, 'rpc'>, at = new Date()): Promise<AiSpending> {
    const { data, error } = await admin.rpc('ai_spending', { p_now: at.toISOString() }).abortSignal(AbortSignal.timeout(3000));
    const spending = spendingSchema.safeParse(error ? null : data);
    if (!spending.success) throw new Error('AI_SPENDING_UNAVAILABLE');
    return spending.data;
}

/** The mark passed since the last letter: the alert sum, twice it, three times it and so on. Null when there is nothing new to tell. */
export function passedMark({ total, told, alert_from: step }: AiSpending): number | null {
    if (step === 0) return null;
    const marks = Math.floor(total / step);
    return marks > Math.floor(told / step) ? marks * step : null;
}

function letter(spending: AiSpending, mark: number, locale: NotificationLocale) {
    const dollars = (microUsd: number) => new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ru-RU', { maximumFractionDigits: 2 }).format(microUsd / 1_000_000);
    const values = {
        month: formatDateInText(new Date(`${spending.month}T00:00:00Z`), locale, { month: 'long', timeZone: 'UTC' }),
        mark: dollars(mark), next: dollars(mark + spending.alert_from), total: dollars(spending.total),
        clientChat: dollars(spending.client_chat), homeChat: dollars(spending.home_chat), cabinet: dollars(spending.cabinet), tips: dollars(spending.weekly_tips),
        origin: getPublicSiteOrigin(),
    };
    return { subject: notificationText(locale, 'server.notifications.aiSpendingSubject', values), text: notificationText(locale, 'server.notifications.aiSpendingText', values) };
}

async function tellAboutMonth(admin: DbClient, at: Date): Promise<boolean> {
    const spending = await readAiSpending(admin, at);
    const mark = passedMark(spending);
    if (mark === null) return false;
    const { data: ids, error } = await admin.rpc('super_admin_user_ids');
    if (error) throw error;
    const letters = await Promise.allSettled((ids ?? []).map(async (id) => {
        const person = await getRecipient(admin as unknown as AdminClient, id, {});
        return sendAccountNotice(person, letter(spending, mark, person.locale));
    }));
    if (!letters.some((result) => result.status === 'fulfilled' && result.value.sent > 0)) throw new Error('AI_SPENDING_NOBODY_REACHED');
    const { error: notKept } = await admin.rpc('ai_spending_told', { p_month: spending.month, p_micro_usd: spending.total });
    if (notKept) throw notKept;
    return true;
}

/** Once a day is not at the last minute of a month: in its first three days the month before is looked at as well, or what it cost at the end stays untold. */
function monthsToCheck(now: Date): Date[] {
    const month = (at: Date) => formatInTimeZone(at, 'Asia/Bishkek', 'yyyy-MM');
    const earlier = new Date(now.getTime() - 3 * 86_400_000);
    return month(earlier) === month(now) ? [now] : [earlier, now];
}

/**
 * Tells the super administrators, by e-mail and in Telegram, that the AI has cost more than the alert sum in a month, and again at every further such sum.
 * It switches nothing off: what bounds the spending is the limit of every place and the daily ceilings. Never throws; a letter nobody got is tried again the
 * next day.
 */
export async function tellAboutAiSpending(admin: DbClient, now = new Date()): Promise<'quiet' | 'told' | 'failed'> {
    try {
        let told = false;
        for (const at of monthsToCheck(now)) told = await tellAboutMonth(admin, at) || told;
        return told ? 'told' : 'quiet';
    } catch (error) {
        logError('AiSpending', 'The cost of the AI could not be checked or told', error);
        return 'failed';
    }
}
