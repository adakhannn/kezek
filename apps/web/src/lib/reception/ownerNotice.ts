import 'server-only';

import { after } from 'next/server';

import { getRecipient, type AdminClient } from '@/lib/businessRoleApplicationNotificationService';
import { escapeHtml } from '@/lib/htmlEscape';
import { logError } from '@/lib/log';
import { notificationText } from '@/lib/notifications/notificationText';
import { isMissingFunction } from '@/lib/scheduling/branchClosuresPublic';
import { sendEmail } from '@/lib/senders/email';
import { sendTelegram } from '@/lib/senders/telegram';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbClient } from '@/lib/supabaseTypes';

/**
 * Letters to the owner about the desk: a laptop was connected, its key was copied, it was closed after too many wrong PINs. Each is a row of desk_log,
 * written in the transaction of what happened (tell_at). It is sent right after the answer; what did not leave is taken again by the next request of
 * a laptop of the salon and by the booking-notifications cron, eight times at most.
 */
const TEXT = {
    connected: ['server.notifications.deskConnectedSubject', 'server.notifications.deskConnectedText'],
    key_copied: ['server.notifications.deskCopiedSubject', 'server.notifications.deskCopiedText'],
    blocked: ['server.notifications.deskBlockedSubject', 'server.notifications.deskBlockedText'],
} as const;
const LAST_ATTEMPT = 8;
type Notice = { id: string; biz_id: string; action: string; attempts: number };

/** True when the owner has it on one channel at least, or has no channel at all: then their page of the desk is what tells them. */
async function send(admin: DbClient, { biz_id, action }: Notice): Promise<boolean> {
    const keys = TEXT[action as keyof typeof TEXT];
    if (!keys) return true;
    const { data: business, error } = await admin.from('businesses').select('name, owner_id').eq('id', biz_id).maybeSingle();
    if (error) throw error;
    if (!business?.owner_id) return true;
    const person = await getRecipient(admin as unknown as AdminClient, business.owner_id, {});
    const values = { business: business.name ?? '', origin: getPublicSiteOrigin() };
    const [subject, text] = keys.map((key) => notificationText(person.locale, key, values));
    const sent = await Promise.allSettled([
        ...(person.canReceiveEmail ? person.emails.map((to) => sendEmail({ to, subject, text, html: `<p>${escapeHtml(text)}</p>` })) : []),
        ...(person.canReceiveTelegram && person.telegramId ? [sendTelegram({ chatId: person.telegramId, text: escapeHtml(text) })] : []),
    ]);
    return sent.length === 0 || sent.some(({ status }) => status === 'fulfilled');
}

export async function runDeskNotices(): Promise<{ claimed: number; sent: number; errors: number }> {
    const result = { claimed: 0, sent: 0, errors: 0 };
    try {
        const admin = getServiceClient();
        const { data, error } = await admin.rpc('desk_notices_claim', { p_limit: 20 });
        if (error) throw error;
        for (const notice of data ?? []) {
            result.claimed += 1;
            let cause = 'every channel failed';
            const done = await send(admin, notice).catch((failure: unknown) => { cause = failure instanceof Error ? failure.name : 'unknown'; return false; });
            const closed = done ? await admin.rpc('desk_notice_sent', { p_id: notice.id }) : null;
            if (done && !closed?.error) result.sent += 1;
            else {
                result.errors += 1;
                logError('ReceptionNotice', 'The owner was not told', { notice: notice.id, action: notice.action, cause, last: notice.attempts >= LAST_ATTEMPT });
            }
        }
    } catch (error) {
        if (!isMissingFunction(error)) {
            result.errors += 1;
            logError('ReceptionNotice', 'The letters of the desk could not be read', { error });
        }
    }
    return result;
}

/** After the answer: the desk does not wait for a letter. */
export function tellOwnersSoon(): void {
    const run = async () => { await runDeskNotices(); };
    try { after(run); } catch { void run(); }
}
