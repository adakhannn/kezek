import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { formatInTimeZone } from 'date-fns-tz';

import type { BillingEntitlements } from '@/lib/billing/billingTypes';
import { readWhatsAppAllowance } from '@/lib/billing/planAccess';
import { logError } from '@/lib/log';
import type { DbClient } from '@/lib/supabaseTypes';

/**
 * The WhatsApp messages of the month are used up (docs/billing/TARIFFS.md §4): until the next one the clients who have neither the app nor Telegram
 * hear nothing there. The «Тариф» page shows it, but nobody opens it every day, so the daily billing run tells the owner (W-010). The notice waits in
 * billing_notifications beside those of the tariffs, one for a month and a limit: a limit that was raised and used up again is told again.
 */

type Admin = Pick<DbClient, 'from' | 'rpc'>;
export type BillingNotice = { id: string; biz_id: string; kind: string; period_key: string; payload: Record<string, unknown> };

const KIND = 'whatsapp_used_up';
/** Places read at a time: the database API answers no more rows at once. */
const PAGE = 1000;
/** Places asked about at once: the database answers about ten requests at a time, and it has others to serve. */
const AT_ONCE = 5;

/**
 * Queues the notice of a place that has no messages left, once for a month and a limit. False when it has some, or its plan has none at all, or
 * something could not be read (tomorrow again). Never throws: one place does not cost the others their notice.
 */
async function queueNotice(admin: Admin, { id, tz }: { id: string; tz: string | null }): Promise<boolean> {
    try {
        if (await readWhatsAppAllowance(admin, id) !== 0) return false;
        const { data, error } = await admin.rpc('business_entitlements', { p_biz: id });
        if (error) throw error;
        const entitlements = data as unknown as BillingEntitlements | null;
        const limit = entitlements?.limits.whatsapp_monthly;
        // The AI limits renew at the same moment: the first day of the next month in the time zone of the business.
        const renewsAt = entitlements?.ai_resets_at;
        if (!limit || !renewsAt || entitlements.usage.whatsapp_this_month < limit) return false;
        const { error: queueError } = await admin.from('billing_notifications').upsert({
            biz_id: id, kind: KIND, period_key: `${formatInTimeZone(renewsAt, resolveBusinessTimeZone(tz), 'yyyy-MM-dd')}:${limit}`,
            payload: { limit, resets_at: renewsAt },
        }, { onConflict: 'biz_id,kind,period_key', ignoreDuplicates: true });
        if (queueError) throw queueError;
        return true;
    } catch (error) {
        logError('WhatsAppUsedUp', 'An owner could not be told that the WhatsApp messages are used up', { bizId: id, error });
        return false;
    }
}

/** Queues the notice of every place that has none left; answers how many such places there are. Never throws. */
export async function queueWhatsAppUsedUp(admin: Admin): Promise<number> {
    let usedUp = 0;
    let asked = 0;
    try {
        for (;;) {
            const { data: places, error } = await admin.from('businesses').select('id,tz').eq('is_approved', true)
                .order('id').range(asked, asked + PAGE - 1);
            if (error) throw error;
            if (places.length === 0) return usedUp;
            for (let first = 0; first < places.length; first += AT_ONCE) {
                const queued = await Promise.all(places.slice(first, first + AT_ONCE).map(place => queueNotice(admin, place)));
                usedUp += queued.filter(Boolean).length;
            }
            asked += places.length;
        }
    } catch (error) {
        logError('WhatsAppUsedUp', 'The places could not be looked through for used up WhatsApp messages', { error });
        return usedUp;
    }
}

/** The notices that wait, taken for a quarter of an hour, as the daily tick takes its own. */
export async function claimWhatsAppUsedUp(admin: Admin, now: Date): Promise<BillingNotice[]> {
    const { data, error } = await admin.from('billing_notifications')
        .update({ claimed_until: new Date(now.getTime() + 15 * 60_000).toISOString() })
        .eq('kind', KIND).is('sent_at', null).lt('attempts', 5)
        .or(`claimed_until.is.null,claimed_until.lt.${now.toISOString()}`)
        .select('id,biz_id,kind,period_key,payload');
    if (error) logError('WhatsAppUsedUp', 'Waiting notices could not be read', { error });
    return (data ?? []) as BillingNotice[];
}

/** Its month is over: a notice that could not be sent in time says nothing true any more. */
export function isPastWhatsAppNotice({ kind, payload }: BillingNotice, now: Date): boolean {
    return kind === KIND && !(Date.parse(String(payload?.resets_at)) > now.getTime());
}
