import type { OutboxEventType } from './types';

// A new channel needs a member here, a branch in outboxTransport and the channel check of
// booking_notification_deliveries widened by a migration (push: 20261125170000).
export type DeliveryChannel = 'email' | 'telegram' | 'whatsapp' | 'push';
/**
 * The team member a message is for and what they must still be in the business when it goes out, checked by
 * begin_booking_notification_delivery before every attempt (B-023): manager, desk (also the branch's administrator,
 * whose text has no number or price) or staff (also an active master). Absent: a client or an address without an account.
 */
export type TeamRecipientAccess = { userId: string; access: 'manager' | 'desk' | 'staff' };
export type PreparedDelivery = { key: string; channel: DeliveryChannel; payload: Record<string, unknown>; recipient?: TeamRecipientAccess };
export type StoredDelivery = {
    delivery_key: string; channel: DeliveryChannel; payload: Record<string, unknown>;
    status: 'pending' | 'sending' | 'sent' | 'failed' | 'ambiguous';
    sent_at: string | null; first_attempt_at: string | null; last_error_code: string | null;
};
export type OutboxEvent = {
    id: string; booking_id: string; booking_revision: number; event_type: OutboxEventType;
    lease_token: string; lease_until: string; prepared_at: string | null; attempts: number;
};
export type DeliveryOutcome = 'retry' | 'failed' | 'ambiguous';
/**
 * Failed deliveries whose recipient address no longer exists (Expo DeviceNotRegistered: the app was
 * removed or the token rotated; `telegram_chat_closed`: the person has blocked the bot). When nothing else reaches the person, the delivery stays failed
 * with its code for review, but the event does not: one stale install must not turn the event, and the queue health, red. Like WhatsApp
 * status failures (R25-07), they are visible per delivery. `recipient_access_lost`: the person left the team
 * between two attempts, so nothing was sent and nothing is wrong.
 */
export const RECIPIENT_GONE_CODES: ReadonlySet<string> = new Set(['push_device_not_registered', 'telegram_chat_closed', 'recipient_access_lost']);
/** Those of them after which another channel may still reach the person. */
export const ADDRESS_CLOSED_CODES: ReadonlySet<string> = new Set(['push_device_not_registered', 'telegram_chat_closed']);
export class ProviderDeliveryError extends Error {
    constructor(readonly code: string, readonly outcome: DeliveryOutcome, readonly retryAfterSeconds = 0) {
        super(code);
        this.name = 'ProviderDeliveryError';
    }
}
