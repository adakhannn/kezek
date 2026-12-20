/**
 * «Позвать сотрудника» (docs/assistant/ASSISTANT.md §v7): a conversation a client handed over from the booking chat to the
 * people of the business. Shapes of /api/public/salons/[slug]/assistant/staff and /api/client-chats, for the site and the app.
 */
export type StaffChatMessage = {
    id: number;
    author: 'client' | 'assistant' | 'staff';
    text: string;
    at: string;
    /** Said to the bot before the person was called. */
    before_call: boolean;
    /** Who of the team wrote; only the team sees it. */
    name?: string | null;
};
export type StaffChatThread = {
    id: string;
    status: 'open' | 'closed';
    created_at: string;
    closed_at: string | null;
    closed_by: 'client' | 'staff' | 'auto' | null;
    unread: boolean;
    messages: StaffChatMessage[];
    /** The team's copy only. */
    biz_id?: string;
    client_name?: string | null;
};
export type StaffChatListItem = {
    id: string;
    status: 'open' | 'closed';
    created_at: string;
    closed_by: 'client' | 'staff' | 'auto' | null;
    /** The client wrote last. */
    waiting: boolean;
    last_at: string;
    client_name: string | null;
    preview: string | null;
};
export type StaffChatInbox = { enabled: boolean; waiting: number; threads: StaffChatListItem[] };

/** Data of a push: to the team (bizId, threadId) and to the client (slug). */
export type ClientChatPushData =
    | { type: 'client_chat'; bizId: string; threadId: string }
    | { type: 'client_chat_reply'; slug: string };

export const STAFF_CHAT_LIMITS = { maxMessageChars: 1000, maxHistoryMessages: 12 } as const;
/** How often an open conversation and the list ask for news, ms. */
export const STAFF_CHAT_POLL_MS = { thread: 5_000, list: 20_000 } as const;
