/**
 * Supabase Auth ends a session with a clear answer. These say nothing about the person: 408 is «too slow», 409 «the same session is being renewed
 * by too many at once», 429 a limit.
 */
export const AUTH_BUSY_STATUSES: readonly number[] = [408, 409, 429];

function isRenewal(input: Parameters<typeof fetch>[0]): boolean {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return url.includes('/auth/v1/token?grant_type=refresh_token');
}

/**
 * The `fetch` of a Supabase client that keeps the session itself, in the browser and in the app. supabase-js forgets a session that has run out after any
 * refusal to renew it, a busy Supabase Auth included, and the person was signed out although the session was alive (B-119). Only after a broken server
 * does it keep the session and ask again, for half a minute: so a busy one is handed over as a broken one.
 *
 * All questions of the page wait meanwhile. A session renewed ahead of time (90 s before its end) needs none of this: the library keeps it itself and goes
 * on with the token that still works, so there the refusal stays what it is. `accessEndsAt` tells when that token of the kept session ends (ms).
 */
export function fetchKeepingSession(baseFetch: typeof fetch, accessEndsAt: () => Promise<number>): typeof fetch {
    return async (input, init) => {
        const answer = await baseFetch(input, init);
        if (!AUTH_BUSY_STATUSES.includes(answer.status) || !isRenewal(input)) return answer;
        const stillWorks = await accessEndsAt().then((end) => end > Date.now(), () => false);
        return stillWorks ? answer : new Response(null, { status: 503 });
    };
}
