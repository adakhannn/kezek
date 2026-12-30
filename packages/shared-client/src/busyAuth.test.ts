import { AUTH_BUSY_STATUSES, fetchKeepingSession } from './busyAuth';

const PROJECT = 'https://project-ref.supabase.co';
const RENEWAL = `${PROJECT}/auth/v1/token?grant_type=refresh_token`;

const runOut = async () => Date.now() - 1_000;

const answering = (status: number) => {
    const answer = new Response('{}', { status });
    return { answer, base: jest.fn(async () => answer) as unknown as typeof fetch };
};

describe('fetchKeepingSession (B-119)', () => {
    it.each(AUTH_BUSY_STATUSES)('a renewal refused with %d looks like a broken server, which supabase-js asks again', async (status) => {
        const { base } = answering(status);
        for (const input of [RENEWAL, new URL(RENEWAL), { url: RENEWAL } as Request]) {
            expect((await fetchKeepingSession(base, runOut)(input, { method: 'POST' })).status).toBe(503);
        }
        expect(base).toHaveBeenLastCalledWith({ url: RENEWAL }, { method: 'POST' });
    });

    it('a session renewed ahead of time needs no such help: its token still works, and nobody waits for the renewal', async () => {
        const { answer, base } = answering(429);
        expect(await fetchKeepingSession(base, async () => Date.now() + 60_000)(RENEWAL)).toBe(answer);
        // Nobody can tell whether it still works: the session is kept rather than lost.
        expect((await fetchKeepingSession(base, () => Promise.reject(new Error('storage')))(RENEWAL)).status).toBe(503);
    });

    it('a clear answer about the session is handed over as it is', async () => {
        for (const status of [200, 400, 401, 403, 500]) {
            const { answer, base } = answering(status);
            expect(await fetchKeepingSession(base, runOut)(RENEWAL)).toBe(answer);
        }
    });

    it('a limit on anything else stays a limit: a code asked for too often, a sign-in by a password', async () => {
        for (const url of [`${PROJECT}/auth/v1/otp`, `${PROJECT}/auth/v1/token?grant_type=password`, `${PROJECT}/auth/v1/token?grant_type=pkce`, `${PROJECT}/rest/v1/rpc/viewer_account`]) {
            const { answer, base } = answering(429);
            expect(await fetchKeepingSession(base, runOut)(url)).toBe(answer);
        }
    });
});
