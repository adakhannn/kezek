import { clearHomeChatHandoff } from './homeChatHandoff';

/**
 * A visitor without an account in «Записаться в чате» (docs/assistant/ASSISTANT.md §v3). The random token of this tab
 * (from the status GET) is the only proof that a draft prepared before signing in is theirs, so it stays in
 * sessionStorage and goes out in a header, never in an address. What was said is carried over the sign-in once, only when
 * the visitor pressed a sign-in button of the chat, for 30 minutes: the next person on a shared browser gets nothing.
 * A client whose session is over goes the same way, and their conversation goes on only for the same client.
 */
export const CHAT_GUEST_HEADER = 'X-Kezek-Chat-Guest';
/** The history key of a guest, where a signed-in client has the hash of their id. */
export const GUEST_VIEWER = 'guest';

const TOKEN_KEY = 'kezek.chatGuest';
const RESUME_KEY = 'kezek.chatGuestResume';
const LIFETIME_MS = 30 * 60_000;
const isToken = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

export function readGuestToken(): string | null {
    try {
        const value = window.sessionStorage.getItem(TOKEN_KEY);
        return isToken(value) ? value : null;
    } catch {
        return null;
    }
}

/** The token of this tab: the first one it was given (the server sends a new one with every status answer). */
export function keepGuestToken(fresh: unknown): string | null {
    if (!isToken(fresh)) return null;
    const kept = readGuestToken();
    if (kept) return kept;
    try {
        window.sessionStorage.setItem(TOKEN_KEY, fresh);
    } catch {
        // Storage blocked: the chat works until the page is left.
    }
    return fresh;
}

/** viewer: whose conversation it is (the key of a client's history), null for a guest. */
export function saveGuestResume(slug: string, messages: unknown[], question: string, viewer: string | null): void {
    clearHomeChatHandoff();
    try {
        window.sessionStorage.setItem(RESUME_KEY, JSON.stringify({ slug, messages: messages.slice(-40), question, viewer, at: Date.now() }));
    } catch {
        // Storage blocked: the chat starts anew after signing in.
    }
}

/** viewer: who has signed in. Somebody else's conversation is thrown away, whatever place is open. */
export function takeGuestResume(slug: string, viewer: string): { messages: unknown[]; question: string } | null {
    try {
        const value = JSON.parse(window.sessionStorage.getItem(RESUME_KEY) ?? 'null') as { slug?: unknown; messages?: unknown; question?: unknown; viewer?: unknown; at?: unknown } | null;
        if (!value) return null;
        const foreign = typeof value.viewer === 'string' && value.viewer !== viewer;
        if (value.slug !== slug && !foreign) return null;
        window.sessionStorage.removeItem(RESUME_KEY);
        if (foreign || !Array.isArray(value.messages) || typeof value.at !== 'number' || Date.now() - value.at >= LIFETIME_MS) return null;
        return { messages: value.messages, question: typeof value.question === 'string' ? value.question : '' };
    } catch {
        return null;
    }
}
