import { isUuid } from '@shared-client/validation';
import { combineChunks, stringFromBase64URL } from '@supabase/ssr';

import { getSupabaseUrl } from '@/lib/env';
import { VIEWER_COOKIE, viewerFromText, type RememberedViewer } from '@/lib/viewerMemory';

/**
 * What a browser says about its own session, read from its cookies. Nobody has been asked, and nobody has checked it: the answers tell what is worth
 * reading ahead, whose memory this is and whether the session has run out, and never what the person may see or do. The middleware and the page read
 * the same here, so they agree on which page begins from memory (W-007).
 */
type ReadCookie = (name: string) => string | undefined;

/** The account that a token names; null for a token that cannot be read. */
export function tokenUserId(token: string | null | undefined): string | null {
    try {
        const payload = token?.split('.')[1];
        if (!payload) return null;
        const { sub } = JSON.parse(stringFromBase64URL(payload)) as { sub?: unknown };
        return typeof sub === 'string' && isUuid(sub) ? sub : null;
    } catch {
        return null;
    }
}

/** Whose session it is and when its access token ends (ms). The browser gives the address itself: lib/env reads what only the server has. */
export async function readHeldSession(read: ReadCookie, supabaseUrl?: string): Promise<{ userId: string; expiresAt: number } | null> {
    try {
        // The name supabase-js gives it (SupabaseClient, `defaultStorageKey`), in parts when it is long.
        const name = `sb-${new URL(supabaseUrl ?? getSupabaseUrl()).hostname.split('.')[0]}-auth-token`;
        const kept = await combineChunks(name, read);
        if (!kept) return null;
        const session = JSON.parse(kept.startsWith('base64-') ? stringFromBase64URL(kept.slice('base64-'.length)) : kept) as { access_token?: string; expires_at?: number };
        const userId = tokenUserId(session.access_token);
        return userId ? { userId, expiresAt: (Number(session.expires_at) || 0) * 1000 } : null;
    } catch {
        return null;
    }
}

/** What the browser remembers of the person whose session it holds. Somebody else may have been signed in here before: that one is not recalled. */
export async function recallViewer(read: ReadCookie): Promise<{ memory: RememberedViewer; expiresAt: number } | null> {
    const memory = viewerFromText(read(VIEWER_COOKIE));
    if (!memory) return null;
    const held = await readHeldSession(read);
    return held?.userId === memory.userId ? { memory, expiresAt: held.expiresAt } : null;
}

/**
 * The browser loads the page as a document. What Next reads inside an open tab is another matter: that is also how a page follows what has just been
 * changed («Сохранить», «Кому», an invitation), so it waits for the truth, and the waiting sign stands meanwhile. An iPhone before iOS 16.4 does not
 * say what it loads, but it asks for text/html only when it opens a page.
 */
export const opensAnew = (headers: Pick<Headers, 'get'>): boolean => {
    const dest = headers.get('sec-fetch-dest');
    return dest ? dest === 'document' : Boolean(headers.get('accept')?.includes('text/html'));
};
