import { assistantEnabled } from '@/lib/assistant/assistantConfig';

/**
 * The client booking chat «Записаться в чате» (AI assistant v3, docs/assistant/ASSISTANT.md §v3). The deployment gate is
 * the owner assistant's (ASSISTANT_ENABLED + ANTHROPIC_API_KEY); a salon also has to opt in
 * (businesses.client_assistant_enabled) and have messages of its tariff left.
 */
export function clientAssistantEnabled(): boolean {
    return assistantEnabled();
}

export const CLIENT_ASSISTANT_LIMITS = {
    /** Earlier messages the client may send (older ones are dropped). */
    maxHistoryMessages: 12,
    /** Characters of one earlier message. */
    maxHistoryChars: 1500,
    /** Characters of the message itself (longer is a 400). */
    maxMessageChars: 500,
    /** Per client across all salons (the shared Redis limiter): messages a minute and a day. */
    messagesPerMinute: 5,
    messagesPerDay: 20,
    /** Confirm and cancel presses per client a minute. */
    draftActionsPerMinute: 20,
    /** Upcoming bookings my_bookings returns. */
    maxMyBookings: 10,
    /** Services and masters a list returns. */
    maxListRows: 60,
} as const;
