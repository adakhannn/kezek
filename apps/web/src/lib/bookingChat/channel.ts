import type { SalonChoice } from './store';

import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import type { WhatsAppAssistantKey } from '@/lib/whatsappAssistant/messages';

/**
 * What one messenger adds to the shared booking conversation (handler.ts): its texts, limits, buttons and the rules about
 * who the sender is. The conversation itself knows no provider.
 */

/** The texts of the conversation, without the dictionary's prefix. */
export type ChatTextKey = WhatsAppAssistantKey extends infer Key ? Key extends `server.whatsAppAssistant.${infer Name}` ? Name : never : never;

/** A neutral answer; the channel renders it as a provider payload. */
export type ChatReply =
    | { type: 'text'; body: string }
    /** A booking proposal with «Записаться» and «Отмена». */
    | { type: 'draft'; draftId: string; body: string; locale: ReportsLocale }
    /** Businesses to choose from, the client's past ones first. */
    | { type: 'choices'; body: string; salons: SalonChoice[]; locale: ReportsLocale };

export type BookingQuery = PromiseLike<{ data: unknown; error: { code?: string } | null }> & {
    eq(column: string, value: unknown): BookingQuery;
    is(column: string, value: null): BookingQuery;
    in(column: string, values: unknown[]): BookingQuery;
    gte(column: string, value: unknown): BookingQuery;
    order(column: string, options?: { ascending?: boolean }): BookingQuery;
    limit(count: number): BookingQuery;
};

export type ChatChannel = {
    id: 'whatsapp';
    logScope: string;
    /** What a log line may say about the sender (never the number or the id itself). */
    logSender: (sender: string) => Record<string, string>;
    text: (locale: ReportsLocale, key: ChatTextKey, values?: Record<string, string | number>) => string;
    /** Per-message note to the model after the cache breakpoint (English, like the tool hints). */
    note: string;
    /** Our buttons: 1 = the action (c book, x cancel, s choose a business), 2 = its id. */
    buttonPattern: RegExp;
    /** The model's answer in the messenger's own formatting and length. */
    answerText: (markdown: string) => string;
    /** The booking name and number of a sender without an account. */
    guest: (sender: string, profileName: string | null) => { phone: string; name: string };
    /** «My bookings» of a sender without an account; the query is already scoped by the business. */
    guestBookings: (query: BookingQuery, sender: string) => BookingQuery;
};

export const BOOKING_CHAT_LIMITS = {
    /** Turns kept per (sender, salon) and sent to the model: the client chat's 8 earlier messages. */
    maxHistoryMessages: 8,
    /** Characters of one stored turn. */
    maxHistoryChars: 1000,
    /** Characters of an inbound message the model reads (longer is cut, the client is told). */
    maxMessageChars: 500,
    /** «другое заведение»: how long a typed text is a salon name (from the last list, not renewed by a search). */
    choosingMs: 15 * 60_000,
    /** Inbound messages one worker run handles (each may call the model). */
    workerBatch: 4,
    /** Worker time budget inside the function's 300 s; a lease is 280 s. */
    workerBudgetMs: 240_000,
} as const;
