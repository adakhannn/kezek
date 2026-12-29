import { assistantEnabled } from '@/lib/assistant/assistantConfig';

/**
 * The client booking chat «Записаться в чате» (AI assistant v3, docs/assistant/ASSISTANT.md §v3). The deployment gate is
 * ASSISTANT_ENABLED + ANTHROPIC_API_KEY (CABINET_ASSISTANT_ENABLED does not matter here); a salon also has to opt in
 * (businesses.client_assistant_enabled) and have messages of its tariff left.
 */
export function clientAssistantEnabled(): boolean {
    return assistantEnabled();
}

/**
 * The model of the booking chats (site, app, WhatsApp, Telegram) and of the search on the home page. Forty times cheaper
 * than the one of the cabinet: every place gets these messages for free, they are short, and a booking is made only by a
 * press of the client. The effort and max_tokens below are chosen for it and change together with it: a dear model with
 * them may cost more than inFlightEstimateMicroUsd a message.
 */
export const CLIENT_ASSISTANT_DEFAULT_MODEL = 'claude-haiku-5-5';

/** The model unless CLIENT_ASSISTANT_MODEL names another one (the same check as ASSISTANT_MODEL). */
export function clientAssistantModel(): string {
    const configured = process.env.CLIENT_ASSISTANT_MODEL?.trim();
    return configured && /^[a-z0-9][a-z0-9.-]{2,79}$/.test(configured) ? configured : CLIENT_ASSISTANT_DEFAULT_MODEL;
}

export const CLIENT_ASSISTANT_LIMITS = {
    /** Rounds in which the model may call tools; after the last one it answers with what it has. */
    maxToolRounds: 4,
    /** max_tokens of every model call; what the model thinks before the answer counts too. */
    maxTokens: 8192,
    /** Effort of every model call: at 'low' this model skips a tool call it needs more often. */
    effort: 'medium',
    /** Earlier messages the client may send (older ones are dropped). */
    maxHistoryMessages: 8,
    /** Characters of one earlier message. */
    maxHistoryChars: 1000,
    /** Characters of the message itself (longer is a 400). */
    maxMessageChars: 500,
    /** Bytes of a chat request body (checked before parsing). */
    maxBodyBytes: 64 * 1024,
    /** Per client across all salons (the shared Redis limiter): messages a minute and a day. */
    messagesPerMinute: 5,
    messagesPerDay: 20,
    /**
     * Enforced in SQL (client_assistant_reserve_message, 20261231100000), listed here for the docs: messages a month per
     * client in one salon, concurrent messages per salon, and the pessimistic cost of one message still in flight.
     */
    monthlyPerClientPerSalon: 30,
    concurrentPerSalon: 3,
    inFlightEstimateMicroUsd: 300_000,
    /**
     * Visitors without an account, per address (a mobile operator puts many people behind one). Their share of the
     * salon's quota is enforced in SQL (20261231370000): 10 messages a month per guest, 20 or a tenth of the quota a day
     * and half of the month's quota for all guests of a salon.
     */
    guestPerAddressPerMinute: 5,
    guestPerAddressPerDay: 40,
    /** Confirm and cancel presses per client a minute. */
    draftActionsPerMinute: 20,
    /** Upcoming bookings my_bookings returns. */
    maxMyBookings: 10,
    /** Services and masters a list returns. */
    maxListRows: 60,
} as const;
