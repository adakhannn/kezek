import { isUuid } from '@shared-client/validation';
import type { SupabaseClient, UserResponse } from '@supabase/supabase-js';
import { headers } from 'next/headers';

type AuthClient = Pick<SupabaseClient, 'auth'>;

/** The `Authorization: Bearer` token of the current request (the mobile app), or null. */
export async function readBearerToken(): Promise<string | null> {
    let header = '';
    try {
        header = (await headers()).get('authorization') ?? '';
    } catch {
        // Outside a request scope (scripts, some tests): only the cookie session applies.
        return null;
    }
    const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    return token || null;
}

/**
 * The account that the caller's token names. Nobody has checked the token yet: the answer only tells what is worth reading ahead and never decides
 * what the caller may see. Null without a session and for a token that cannot be read.
 */
async function readClaimedUserId(supabase: AuthClient): Promise<string | null> {
    try {
        const token = await readBearerToken() ?? (await supabase.auth.getSession()).data.session?.access_token;
        const payload = token?.split('.')[1];
        if (!payload) return null;
        const { sub } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sub?: unknown };
        return typeof sub === 'string' && isUuid(sub) ? sub : null;
    } catch {
        return null;
    }
}

/**
 * auth.getUser() and, in the same round trip, the first reads that wait for its answer. Each question to the database takes from 50 ms to a second,
 * and every cabinet page used to ask "who is this" before anything else (B-102).
 *
 * `readAhead` gets an account that nobody has confirmed, so it may only read. What it has read leaves this function only when getUser() names the
 * same account. Otherwise, and when `readAhead` throws, `ahead` is null and the caller reads the ordinary way. A query that has failed does not
 * throw: supabase-js answers with an error, and that answer is in `ahead` like any other.
 */
export async function getUserAndReadAhead<T>(
    supabase: AuthClient,
    readAhead: (claimedUserId: string) => Promise<T>,
): Promise<UserResponse & { ahead: T | null }> {
    // The check is asked first and waits for nothing. Both of them look at the session, and one that has to be renewed is renewed once for the two;
    // when that fails, both hear why. A check asked after the session would find none and take a busy Supabase Auth (429) for a signed-out person.
    const check = supabase.auth.getUser();
    const read = readClaimedUserId(supabase)
        .then(async (claimed) => (claimed ? { claimed, rows: await readAhead(claimed) } : null))
        .catch(() => null);
    const [user, ahead] = await Promise.all([check, read]);
    return { ...user, ahead: ahead && user.data?.user?.id === ahead.claimed ? ahead.rows : null };
}
