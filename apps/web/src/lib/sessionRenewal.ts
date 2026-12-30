import { createServerClient, type CookieOptions } from '@supabase/ssr';

import { getSupabaseAnonKey, getSupabaseUrl } from '@/lib/env';
import { isInvalidRefreshTokenError, isSignedOutAnswer, isSupabaseAuthCookie } from '@/lib/supabaseAuthRecovery';

export type CookieChange = { name: string; value: string; options: CookieOptions };

/** On the request of a page that the middleware did not hold up for the renewal: its first words send the browser for the cookies (SessionRenewal). */
export const RENEWAL_LEFT_HEADER = 'x-kezek-renewal-left';

/** supabase-js renews a session this long before its end (auth-js, EXPIRY_MARGIN_MS). */
const RENEWED_BEFORE_END_MS = 90_000;
export const isRenewalDue = (expiresAt: number): boolean => expiresAt - Date.now() < RENEWED_BEFORE_END_MS;

/**
 * Renews the session that a browser holds, if it has run out or is about to, and tells which cookies to write. Nothing is decided here: every page and
 * route checks the person with getUser().
 *
 * A session whose answer never reached the browser is not lost: Supabase Auth gives the present one again to whoever comes with the one before it,
 * however late, and to several at once. So the page may renew it for its own questions while the browser asks for its cookies (docs/SIGN_IN.md).
 */
export async function renewSession(held: { name: string; value: string }[]): Promise<CookieChange[]> {
    const changes: CookieChange[] = [];
    const supabase = createServerClient(getSupabaseUrl(), getSupabaseAnonKey(), {
        cookies: { getAll: () => held, setAll: (cookies: CookieChange[]) => { changes.push(...cookies); } },
    });
    // getClaims() asked Supabase Auth on each page as well, because the project signs its tokens with a shared secret, and nobody used the answer (B-102).
    const { error } = await supabase.auth.getSession();
    if (!error) return changes;
    if (isInvalidRefreshTokenError(error) || isSignedOutAnswer(error)) {
        return held.filter(({ name }) => isSupabaseAuthCookie(name)).map(({ name }) => ({ name, value: '', options: { path: '/', maxAge: 0 } }));
    }
    // Supabase Auth was busy or silent. supabase-js throws the session away all the same, but nobody has said that it is over: the browser keeps it.
    const { logWarn } = await import('@/lib/log');
    logWarn('SessionRenewal', 'The session could not be renewed', error);
    return [];
}
