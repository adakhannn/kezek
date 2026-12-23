import type { SalonChoice, SalonRef } from './store';

import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import type { WhatsAppAssistantKey } from '@/lib/whatsappAssistant/messages';

/**
 * What one messenger adds to the shared booking conversation (handler.ts): its texts, limits, buttons and the rules about
 * who the sender is. The conversation itself knows no provider.
 */

/** The texts of the conversation, without the dictionary's prefix. */
export type ChatTextKey = WhatsAppAssistantKey extends infer Key ? Key extends `server.whatsAppAssistant.${infer Name}` ? Name : never : never;

/** A button of the booking by steps (guided.ts): data = «action:choice», the channel adds its own prefix; a button of an own booking (bookingReply) has its own. */
export type ChatButton = { title: string; data: string };

/** A neutral answer; the channel renders it as a provider payload. */
export type ChatReply =
    | { type: 'text'; body: string }
    /** A booking proposal with «Записаться» and «Отмена». */
    | { type: 'draft'; draftId: string; body: string; locale: ReportsLocale; /** A visitor is named already. */ forOther: boolean }
    /** Businesses to choose from, the client's past ones first. */
    | { type: 'choices'; body: string; salons: SalonChoice[]; locale: ReportsLocale; /** The salon chosen last, shown first (/start). */ last?: string }
    /** «Записаться» pressed by a guest whose number the messenger did not give: a button that shares it. */
    | { type: 'ask_contact'; body: string; locale: ReportsLocale }
    /** A step of the booking by buttons; only a channel with `direct`. */
    | { type: 'buttons'; body: string; rows: ChatButton[][]; locale: ReportsLocale }
    /** Silent for a day: go on with the same business or choose another one. */
    | { type: 'resume'; body: string; salon: SalonRef; locale: ReportsLocale };

/** A command of the messenger's own syntax (Telegram's /start …), already read by the channel. */
export type ChatCommand =
    | { kind: 'stop' | 'start' | 'list' | 'help'; locale: ReportsLocale | null }
    | { kind: 'code'; code: string; locale: ReportsLocale | null };

/** The texts only a channel with `direct` needs. */
export type DirectTextKey = 'intro' | 'help' | 'noBusinesses' | 'resume' | 'textOnly' | 'contact.ask' | 'contact.askAccount' | 'contact.foreign' | 'contact.notNeeded' | 'contact.linked' | 'startChoice'
    | 'menu.branch' | 'menu.empty' | 'menu.service' | 'menu.master' | 'menu.masterLine' | 'menu.day' | 'menu.time' | 'menu.noTime' | 'menu.dayFull' | 'menu.taken'
    | 'menu.failed' | 'menu.price' | 'menu.minutes' | 'button.other' | 'button.moreServices' | 'button.otherBranch' | 'button.otherService'
    | 'button.anyMaster' | 'button.moreDays' | 'button.otherDay' | 'button.steps'
    | 'other.ask' | 'button.forOther' | 'button.staff' | 'button.bot' | 'staff.asked' | 'staff.called' | 'staff.already' | 'staff.back' | 'staff.guest' | 'staff.off' | 'staff.limit' | 'staff.failed';

export type BookingQuery = PromiseLike<{ data: unknown; error: { code?: string } | null }> & {
    eq(column: string, value: unknown): BookingQuery;
    is(column: string, value: null): BookingQuery;
    in(column: string, values: unknown[]): BookingQuery;
    gte(column: string, value: unknown): BookingQuery;
    order(column: string, options?: { ascending?: boolean }): BookingQuery;
    limit(count: number): BookingQuery;
};

export type ChatChannel = {
    id: 'whatsapp' | 'telegram';
    logScope: string;
    /** What a log line may say about the sender (never the number or the id itself). */
    logSender: (sender: string) => Record<string, string>;
    text: (locale: ReportsLocale, key: ChatTextKey, values?: Record<string, string | number>) => string;
    /** Per-message note to the model after the cache breakpoint (English, like the tool hints). */
    note: string;
    /**
     * Our buttons: 1 = the action (c book, x cancel, s choose a business; with `direct` also l the list, the steps of guided.ts,
     * o the proposal is for another person, p call a person of the business, b back to the bot), 2 = its id.
     */
    buttonPattern: RegExp;
    /** The model's answer in the messenger's own formatting and length. */
    answerText: (markdown: string) => string;
    /** The booking name and number of a sender without an account; null = the messenger gives no number. */
    guest: (sender: string, profileName: string | null) => { phone: string | null; name: string };
    /**
     * «My bookings» of a sender without an account; the query is already scoped by the business. Null = the sender proves no
     * number: only the bookings made from this very chat.
     */
    guestBookings: (query: BookingQuery, sender: string) => BookingQuery | null;
    /**
     * A messenger where nobody else reads the chat (Telegram: the bot is ours alone): every message gets an answer, a client
     * without a business gets the list, a day of silence asks before the model is used again, and a guest shares the number.
     * Absent in WhatsApp, where the rest of the messages belong to the platform's inbox.
     */
    direct?: {
        text: (locale: ReportsLocale, key: DirectTextKey, values?: Record<string, string | number>) => string;
        command: (text: string) => ChatCommand | null;
    };
};

export const BOOKING_CHAT_LIMITS = {
    /** Turns kept per (sender, salon) and sent to the model: the client chat's 8 earlier messages. */
    maxHistoryMessages: 8,
    /** Characters of one stored turn. */
    maxHistoryChars: 1000,
    /** Characters of an inbound message the model reads (longer is cut, the client is told). */
    maxMessageChars: 500,
    /** A channel with `direct`: after this much silence free text does not reach the model until the client goes on. */
    conversationMs: 24 * 3_600_000,
    /** «другое заведение»: how long a typed text is a salon name (from the last list, not renewed by a search). */
    choosingMs: 15 * 60_000,
    /** Inbound messages one worker run handles (each may call the model). */
    workerBatch: 4,
    /** Worker time budget inside the function's 300 s; a lease is 280 s. */
    workerBudgetMs: 240_000,
} as const;
