/**
 * What a visitor wrote on the home page, carried to the chat of the business they chose (docs/assistant/ASSISTANT.md §v6).
 * sessionStorage, never the address: the words are personal. It lives 30 minutes, so a guest can sign in on the way; a
 * sign-out clears it with the rest of sessionStorage.
 */
const KEY = 'kezek.homeChat';
const LIFETIME_MS = 30 * 60_000;

export function saveHomeChatHandoff(slug: string, text: string): void {
    try {
        window.sessionStorage.setItem(KEY, JSON.stringify({ slug, text, at: Date.now() }));
    } catch {
        // Storage blocked: the chat opens empty.
    }
}

export function peekHomeChatHandoff(slug: string): string | null {
    try {
        const value = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null') as { slug?: unknown; text?: unknown; at?: unknown } | null;
        if (!value || value.slug !== slug || typeof value.text !== 'string' || typeof value.at !== 'number') return null;
        return Date.now() - value.at < LIFETIME_MS ? value.text : null;
    } catch {
        return null;
    }
}

export function clearHomeChatHandoff(): void {
    try {
        window.sessionStorage.removeItem(KEY);
    } catch {
        // Nothing was stored either.
    }
}
