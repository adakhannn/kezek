import type { Recipient } from '@/lib/businessRoleApplicationNotificationService';
import { escapeHtml } from '@/lib/htmlEscape';
import { sendEmail } from '@/lib/senders/email';
import { sendTelegram } from '@/lib/senders/telegram';

type Person = Pick<Recipient, 'canReceiveEmail' | 'emails' | 'canReceiveTelegram' | 'telegramId'>;

/** A short letter to one account, by e-mail and in Telegram at once: how many channels the account has and how many of them took it. */
export async function sendAccountNotice(person: Person, { subject, text }: { subject: string; text: string }): Promise<{ channels: number; sent: number }> {
    const results = await Promise.allSettled([
        ...(person.canReceiveEmail ? person.emails.map((to) => sendEmail({ to, subject, text, html: `<p>${escapeHtml(text)}</p>` })) : []),
        ...(person.canReceiveTelegram && person.telegramId ? [sendTelegram({ chatId: person.telegramId, text: escapeHtml(text) })] : []),
    ]);
    return { channels: results.length, sent: results.filter(({ status }) => status === 'fulfilled').length };
}
