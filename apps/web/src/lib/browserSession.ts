import type { AuthChangeEvent, Session } from '@supabase/supabase-js';

import { earlyRenewalDone } from './earlyRenewal';
import { logErrorSafe } from './logSafe';

/**
 * The visitor's session for the parts of the page that every visitor loads (header, auth listener, hearts): they know
 * whether there is one from the cookie, and the Supabase client (62 KB) arrives after the page works, not before.
 */

/** Whether this browser holds a session cookie. createBrowserClient keeps the session there, readable; a half-finished sign-in is not one. */
export function hasSessionCookie(): boolean {
    if (typeof document === 'undefined') return false;
    return document.cookie.split(';').some((cookie) => /^\s*sb-.+-auth-token(?:\.\d+)?=./.test(cookie));
}

/** The page itself has opened or renewed the session, and an iPhone forgets in a week what a page has written: the server writes it once more (B-118). */
export async function makeSessionLast(): Promise<void> {
    try {
        await fetch('/api/auth/renew', { method: 'POST' });
    } catch {
        // No connection: the browser keeps it as it keeps the cookies of a page.
    }
}

/**
 * supabase.auth.onAuthStateChange, subscribed once the client has loaded; returns the unsubscribe. A change made before
 * that arrives as INITIAL_SESSION: compare it with hasSessionCookie() read at the start.
 */
export function onAuthChange(listener: (event: AuthChangeEvent, session: Session | null) => void): () => void {
    let stopped = false;
    let unsubscribe: (() => void) | null = null;
    earlyRenewalDone().then(() => import('./supabaseClient')).then(({ supabase }) => {
        if (stopped) return;
        const { data: { subscription } } = supabase.auth.onAuthStateChange(listener);
        unsubscribe = () => subscription.unsubscribe();
    }).catch((error) => logErrorSafe('BrowserSession', 'Auth listener did not start', error));
    return () => {
        stopped = true;
        unsubscribe?.();
    };
}
