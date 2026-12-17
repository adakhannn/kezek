import 'server-only';

import { after } from 'next/server';

import { getRecipient, type AdminClient } from '@/lib/businessRoleApplicationNotificationService';
import { escapeHtml } from '@/lib/htmlEscape';
import { logError } from '@/lib/log';
import { notificationText } from '@/lib/notifications/notificationText';
import { sendEmail } from '@/lib/senders/email';
import { sendTelegram } from '@/lib/senders/telegram';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';
import { getServiceClient } from '@/lib/supabaseService';

export type DeskNotice = 'connected' | 'copied';
const TEXT = {
    connected: ['server.notifications.deskConnectedSubject', 'server.notifications.deskConnectedText'],
    copied: ['server.notifications.deskCopiedSubject', 'server.notifications.deskCopiedText'],
} as const;

/** Writes to the owner that a laptop was connected, or that the key of one was copied. A failure is logged and stops nothing. */
export async function sendDeskNotice(bizId: string, notice: DeskNotice): Promise<void> {
    try {
        const admin = getServiceClient();
        const { data: business, error } = await admin.from('businesses').select('name, owner_id').eq('id', bizId).maybeSingle();
        if (error) throw error;
        if (!business?.owner_id) return;
        const person = await getRecipient(admin as unknown as AdminClient, business.owner_id, {});
        const values = { business: business.name ?? '', origin: getPublicSiteOrigin() };
        const [subject, text] = TEXT[notice].map((key) => notificationText(person.locale, key, values));
        const sent = await Promise.allSettled([
            ...(person.canReceiveEmail ? person.emails.map((to) => sendEmail({ to, subject, text, html: `<p>${escapeHtml(text)}</p>` })) : []),
            ...(person.canReceiveTelegram && person.telegramId ? [sendTelegram({ chatId: person.telegramId, text: escapeHtml(text) })] : []),
        ]);
        const failed = sent.filter(({ status }) => status === 'rejected').length;
        if (failed) logError('ReceptionNotice', 'The owner was not told on every channel', { bizId, notice, failed });
    } catch (error) {
        logError('ReceptionNotice', 'The owner was not told', { bizId, notice, error: error instanceof Error ? error.name : 'unknown' });
    }
}

/** After the answer: the desk does not wait for a letter. */
export function tellOwnerAboutDesk(bizId: string, notice: DeskNotice): void {
    const send = () => sendDeskNotice(bizId, notice);
    try { after(send); } catch { void send(); }
}
