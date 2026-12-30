/** @jest-environment node */
// The real supabase-js: what it does with a session that has run out when Supabase Auth is busy (B-119).
import { fetchKeepingSession } from '@shared-client/busyAuth';
import { createClient } from '@supabase/supabase-js';

import { ME, sessionOf } from '../helpers/heldSession';

const KEY = 'sb-test-auth-token';
const refusal = (status: number, code: string) => new Response(JSON.stringify({ code, message: code }), {
    status, headers: { 'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01' },
});

const HOUR = 60 * 60_000;

/** The session left in the storage after the client has tried to renew it, and how long whoever asked for it has waited. */
async function leftAfter(answers: () => Response, wrap: (base: typeof fetch, accessEndsAt: () => Promise<number>) => typeof fetch, endsIn = -HOUR) {
    const kept = new Map([[KEY, JSON.stringify(sessionOf(ME, { endsIn }))]]);
    const asked = jest.fn(async () => answers());
    const client = createClient('https://test.supabase.co', 'anon', {
        auth: {
            storageKey: KEY, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false,
            storage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); }, removeItem: (key) => { kept.delete(key); } },
        },
        global: { fetch: wrap(asked as unknown as typeof fetch, async () => JSON.parse(kept.get(KEY) ?? '{}').expires_at * 1000) },
    });
    const began = Date.now();
    const session = client.auth.getSession().then(({ data }) => ({ waited: Date.now() - began, given: Boolean(data.session) }));
    await jest.advanceTimersByTimeAsync(60_000);
    return { left: kept.has(KEY), asked: asked.mock.calls.length, ...await session };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('a session that has run out while Supabase Auth is busy', () => {
    it.each([[408, 'request_timeout'], [409, 'conflict'], [429, 'over_request_rate_limit']])('%d %s: stays, and is asked for again', async (status, code) => {
        const { left, asked } = await leftAfter(() => refusal(status, code), fetchKeepingSession);
        expect(left).toBe(true);
        expect(asked).toBeGreaterThan(1);
    });

    it('supabase-js itself would forget it: when this fails, the library has learnt it and fetchKeepingSession can go', async () => {
        expect(await leftAfter(() => refusal(429, 'over_request_rate_limit'), (base) => base)).toMatchObject({ left: false, asked: 1 });
    });

    // The usual moment of a renewal in an open tab: the questions of the page go on with the token that still works.
    it.each([[409, 'conflict'], [429, 'over_request_rate_limit']])('%d %s with a minute left: asked once, and nobody waits', async (status, code) => {
        expect(await leftAfter(() => refusal(status, code), fetchKeepingSession, 60_000)).toEqual({ left: true, asked: 1, waited: 0, given: true });
    });

    it('a session that is over is forgotten at once', async () => {
        expect(await leftAfter(() => refusal(400, 'refresh_token_not_found'), fetchKeepingSession)).toMatchObject({ left: false, asked: 1, given: false });
    });
});
