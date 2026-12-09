import { createHash, randomBytes } from 'node:crypto';

import { RETURN_REMINDER_TOKEN_PATTERN } from '@shared-client/returnReminders';

/**
 * Return reminder links /rr/<token> (docs/RETURN_REMINDERS.md): 32 random bytes as base64url (43 characters),
 * like review links. return_reminder_tokens keeps only the SHA-256 hex of the token; the raw link is in the
 * prepared delivery payload while the outbox event is being sent and is redacted there when the event ends
 * (trigger booking_notification_outbox_redact_return_links, 20261226090200). logSafe masks /rr/<token>.
 */
export { RETURN_REMINDER_TOKEN_PATTERN };

export function hashReturnReminderToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function createReturnReminderToken(): { token: string; hash: string } {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: hashReturnReminderToken(token) };
}

/** The public link of a token on the site; `stop` opens the page at «Больше не напоминать». */
export function returnReminderLink(origin: string, token: string, stop = false): string {
    return `${origin.replace(/\/+$/, '')}/rr/${token}${stop ? '?stop=1' : ''}`;
}
