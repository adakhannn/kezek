/**
 * The conversations of the two AI chats, kept only in memory for this app run — the app's equivalent of the website's
 * `sessionStorage` (docs/assistant/ASSISTANT.md: Kelchi does not store conversations). Keys are the website's:
 *   «Помощник»          `kezek_assistant_chat:<userId>:<bizId>` (the website's key plus the person: one phone, two accounts);
 *   «Записаться в чате» `kezek.clientChat.<viewer>.<slug>`, viewer = the status GET's one-way hash of the user id.
 * Sign-out and a session change clear everything (accountLocalState.ts); the client chat also drops other viewers'
 * histories when it learns who is signed in, as the website does on a shared browser.
 *
 * Generation: every clear starts a new one. A screen takes the generation when it reads its history and passes it on
 * every write; a write of an older generation (a chat still open, or an answer still streaming, when the account
 * signed out) is ignored, so a cleared conversation never comes back.
 */
const store = new Map<string, unknown[]>();
let generation = 0;

export function chatHistoryGeneration(): number {
    return generation;
}

/** At most this many messages are kept per conversation (the website keeps the client chat's last 40). */
const MAX_MESSAGES = 40;

export const CLIENT_CHAT_PREFIX = 'kezek.clientChat.';

export function assistantHistoryKey(userId: string | null, bizId: string): string {
    return `kezek_assistant_chat:${userId ?? 'anon'}:${bizId}`;
}

export function clientChatHistoryKey(viewer: string, slug: string): string {
    return `${CLIENT_CHAT_PREFIX}${viewer}.${slug}`;
}

export function readChatHistory<T>(key: string): T[] {
    return (store.get(key) as T[] | undefined)?.slice() ?? [];
}

export function writeChatHistory<T>(key: string, messages: readonly T[], since: number): void {
    if (since !== generation) return;
    if (messages.length === 0) store.delete(key);
    else store.set(key, messages.slice(-MAX_MESSAGES));
}

/** Removes the client chat history of everyone but this viewer (all of it when nobody is signed in). */
export function purgeOtherClientChatHistory(viewer: string | null): void {
    const own = viewer ? `${CLIENT_CHAT_PREFIX}${viewer}.` : null;
    for (const key of Array.from(store.keys())) {
        if (key.startsWith(CLIENT_CHAT_PREFIX) && (!own || !key.startsWith(own))) store.delete(key);
    }
}

/** The history key of a visitor without an account, where a signed-in client has the hash of their id. */
export const GUEST_VIEWER = 'guest';
let guestToken: string | null = null;

/**
 * The key of a visitor without an account (from the client chat's status GET), the proof that a draft prepared before
 * signing in is theirs. In memory only, the first one of this app run; gone with the histories.
 */
export function keepGuestChatToken(fresh: unknown): string | null {
    if (typeof fresh !== 'string' || !/^[0-9a-f]{64}$/.test(fresh)) return null;
    guestToken ??= fresh;
    return guestToken;
}

export function guestChatToken(): string | null {
    return guestToken;
}

export function clearChatHistories(): void {
    store.clear();
    guestToken = null;
    generation += 1;
}
