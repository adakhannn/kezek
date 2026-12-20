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
/** How often an open conversation and the list ask for news while they are lively, ms. */
export const STAFF_CHAT_POLL_MS = { thread: 5_000, list: 20_000 } as const;

/**
 * The next poll, ms: a conversation asks every 5 s while someone wrote in the last minute, every 10 s
 * up to 5 minutes, then every 30 s; the list every 20 s while a conversation moved in the last
 * 5 minutes, then every 60 s. Every poll is a paid call of the website (Vercel Active CPU), and a
 * chat left open on a screen used to ask 720 times an hour.
 */
export function staffChatPollMs(kind: 'thread' | 'list', lastAt: string | null | undefined, now: number = Date.now()): number {
    const at = lastAt ? Date.parse(lastAt) : Number.NaN;
    const age = Number.isFinite(at) ? Math.max(0, now - at) : Number.POSITIVE_INFINITY;
    if (kind === 'list') return age < 300_000 ? STAFF_CHAT_POLL_MS.list : 60_000;
    if (age < 60_000) return STAFF_CHAT_POLL_MS.thread;
    return age < 300_000 ? 10_000 : 30_000;
}

/** When a conversation last moved: its newest message, else its start. */
export function staffChatLastAt(thread: Pick<StaffChatThread, 'created_at' | 'messages'> | null | undefined): string | null {
    if (!thread) return null;
    return thread.messages[thread.messages.length - 1]?.at ?? thread.created_at;
}

/** When the list last moved: its newest conversation. */
export function staffChatListLastAt(threads: ReadonlyArray<Pick<StaffChatListItem, 'last_at'>> | null | undefined): string | null {
    let newest: string | null = null;
    for (const one of threads ?? []) if (!newest || Date.parse(one.last_at) > Date.parse(newest)) newest = one.last_at;
    return newest;
}
