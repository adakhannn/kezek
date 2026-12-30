import { createSupabaseProxyFetch, resetSupabaseRoutesForTests, SUPABASE_PROXY_STATUS_HEADER } from '@shared-client/supabaseProxy';

import { secureSessionStorage } from '../../lib/secureSessionStorage';
import {
    appSupabaseClientFetch,
    appSupabaseProxyConfig,
    appSupabaseProxyFetch,
    displayStorageUrl,
    resetSupabaseProxyCacheForTests,
} from '../../lib/supabaseProxy';

jest.mock('../../lib/secureSessionStorage', () => ({ secureSessionStorage: { getItem: jest.fn(async () => null) } }));

const SUPABASE = 'https://project-ref.supabase.co';
const PROXY = 'https://kelchi.kg/sb';
const PROXY_ENV = 'EXPO_PUBLIC_SUPABASE_PROXY_URL';
const URL_ENV = 'EXPO_PUBLIC_SUPABASE_URL';
const saved = { proxy: process.env[PROXY_ENV], url: process.env[URL_ENV] };

function restore(name: string, value: string | undefined) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
}

afterEach(() => {
    restore(PROXY_ENV, saved.proxy);
    restore(URL_ENV, saved.url);
    resetSupabaseProxyCacheForTests();
    resetSupabaseRoutesForTests();
});

const HEALTH = `${SUPABASE}/auth/v1/health`;
/** supabase.co blocked on this network (the reason the proxy exists): the direct check fails, the proxy answers. */
function blockedNetwork() {
    return jest.fn(async (input: RequestInfo | URL) => {
        if (String(input).startsWith(SUPABASE)) throw new TypeError('Network request failed');
        return new Response('{}');
    });
}

describe('app Supabase proxy (R25-31)', () => {
    test('unset: off, the client keeps its direct fetch and photos are untouched', () => {
        delete process.env[PROXY_ENV];
        process.env[URL_ENV] = SUPABASE;
        expect(appSupabaseProxyConfig()).toBeNull();
        expect(appSupabaseProxyFetch()).toBeNull();
        const photo = `${SUPABASE}/storage/v1/object/public/avatars/1.jpg`;
        expect(displayStorageUrl(photo)).toBe(photo);
    });

    test('a relative proxy URL is ignored in the app (no origin to resolve it)', () => {
        expect(appSupabaseProxyConfig(SUPABASE, '/sb')).toBeNull();
    });

    test('set: photos stay direct until the direct address is found blocked, then go through the proxy', async () => {
        process.env[PROXY_ENV] = PROXY;
        process.env[URL_ENV] = SUPABASE;
        const photo = `${SUPABASE}/storage/v1/object/public/avatars/1.jpg`;
        expect(displayStorageUrl(photo)).toBe(photo);
        await createSupabaseProxyFetch(appSupabaseProxyConfig(SUPABASE, PROXY), blockedNetwork() as unknown as typeof fetch)(`${SUPABASE}/rest/v1/x`);
        expect(displayStorageUrl(photo)).toBe(`${PROXY}/storage/v1/object/public/avatars/1.jpg`);
        expect(displayStorageUrl('https://t.me/i/userpic/1.jpg')).toBe('https://t.me/i/userpic/1.jpg');
        expect(displayStorageUrl(null)).toBeNull();
    });

    test('set and blocked: requests are rewritten inside the timeout-bounded fetch, the client URL stays the same', async () => {
        const base = blockedNetwork();
        const realFetch = global.fetch;
        global.fetch = base as unknown as typeof fetch;
        try {
            await appSupabaseClientFetch(appSupabaseProxyConfig(SUPABASE, PROXY))(`${SUPABASE}/auth/v1/token?grant_type=refresh_token`, { method: 'POST' });
        } finally {
            global.fetch = realFetch;
        }
        expect(base.mock.calls.map(([url]) => String(url))).toEqual([HEALTH, `${PROXY}/auth/v1/token?grant_type=refresh_token`]);
        expect((base.mock.calls[1] as unknown as [string, RequestInit])[1].signal).toBeDefined();
    });

    test('a busy Supabase Auth ends no session: its refusal to renew is asked again, a code asked for too often is not (B-119)', async () => {
        const realFetch = global.fetch;
        global.fetch = jest.fn(async () => new Response('{}', { status: 429 })) as unknown as typeof fetch;
        try {
            process.env[URL_ENV] = SUPABASE;
            const client = appSupabaseClientFetch(null);
            const renew = async () => (await client(`${SUPABASE}/auth/v1/token?grant_type=refresh_token`, { method: 'POST' })).status;
            expect(await renew()).toBe(503);
            // With a token that still works the library keeps the session itself, and no screen waits for the renewal.
            for (const [endsIn, status] of [[-60, 503], [60, 429]]) {
                jest.mocked(secureSessionStorage.getItem).mockResolvedValueOnce(JSON.stringify({ expires_at: Math.floor(Date.now() / 1000) + endsIn }));
                expect(await renew()).toBe(status);
            }
            expect(secureSessionStorage.getItem).toHaveBeenLastCalledWith('sb-project-ref-auth-token');
            expect((await client(`${SUPABASE}/auth/v1/otp`, { method: 'POST' })).status).toBe(429);
        } finally {
            global.fetch = realFetch;
        }
    });

    describe('the app client: direct first, writes never repeated (audit A3)', () => {
        const REST = `${SUPABASE}/rest/v1`;
        const realFetch = global.fetch;
        /** open: Supabase answers; blocked: a network error; silent: packets are dropped, nothing ever answers. */
        let direct: 'open' | 'blocked' | 'silent';
        let sent: string[];
        beforeEach(() => {
            direct = 'open';
            sent = [];
            global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
                const url = String(input);
                sent.push(`${init?.method ?? 'GET'} ${url}`);
                if (!url.startsWith(SUPABASE) || direct === 'open') return Promise.resolve(new Response('{}'));
                if (direct === 'blocked') return Promise.reject(new TypeError('Network request failed'));
                return new Promise((_, reject) => {
                    init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })));
                });
            }) as unknown as typeof fetch;
        });
        afterEach(() => {
            jest.useRealTimers();
            global.fetch = realFetch;
        });
        const client = () => appSupabaseClientFetch(appSupabaseProxyConfig(SUPABASE, PROXY));

        test('an open network never touches the proxy, photos included', async () => {
            process.env[PROXY_ENV] = PROXY;
            process.env[URL_ENV] = SUPABASE;
            const request = client();
            await request(`${REST}/bookings`);
            await request(`${REST}/bookings`, { method: 'POST', body: '{}' });
            expect(sent).toEqual([`GET ${HEALTH}`, `GET ${REST}/bookings`, `POST ${REST}/bookings`]);
            const photo = `${SUPABASE}/storage/v1/object/public/avatars/1.jpg`;
            expect(displayStorageUrl(photo)).toBe(photo);
        });

        test.each(['POST', 'PATCH', 'DELETE'])('a %s that failed after it was sent is not replayed through the proxy', async (method) => {
            const request = client();
            await request(`${REST}/a`);
            direct = 'blocked';
            sent.length = 0;
            await expect(request(`${REST}/bookings`, { method })).rejects.toThrow('Network request failed');
            expect(sent).toEqual([`${method} ${REST}/bookings`, `GET ${HEALTH}`]);
            // The person's own next attempt goes to the proxy at once.
            await request(`${REST}/bookings`, { method });
            expect(sent.at(-1)).toBe(`${method} ${PROXY}/rest/v1/bookings`);
        });

        test('a read that failed mid-session moves to the proxy by itself', async () => {
            const request = client();
            await request(`${REST}/a`);
            direct = 'blocked';
            sent.length = 0;
            await expect(request(`${REST}/b`)).resolves.toBeInstanceOf(Response);
            expect(sent).toEqual([`GET ${REST}/b`, `GET ${HEALTH}`, `GET ${PROXY}/rest/v1/b`]);
        });

        test('dropped silently: the timed-out request is not repeated, the next one finds the proxy', async () => {
            jest.useFakeTimers();
            const request = client();
            await request(`${REST}/a`);
            direct = 'silent';
            sent.length = 0;
            const write = expect(request(`${REST}/bookings`, { method: 'POST' })).rejects.toThrow('Supabase request timed out');
            await jest.advanceTimersByTimeAsync(20_000);
            await write;
            expect(sent).toEqual([`POST ${REST}/bookings`]);

            const read = request(`${REST}/bookings`);
            await jest.advanceTimersByTimeAsync(4_000);
            await expect(read).resolves.toBeInstanceOf(Response);
            expect(sent.slice(1)).toEqual([`GET ${HEALTH}`, `GET ${PROXY}/rest/v1/bookings`]);
        });
    });

    test('server proxy switched off: falls back to the direct address', async () => {
        const base = jest.fn()
            .mockRejectedValueOnce(new TypeError('Network request failed')) // the direct check
            .mockResolvedValueOnce(new Response(null, { status: 404, headers: { [SUPABASE_PROXY_STATUS_HEADER]: 'disabled' } }))
            .mockResolvedValue(new Response('{}'));
        const realFetch = global.fetch;
        global.fetch = base as unknown as typeof fetch;
        try {
            const proxyFetch = appSupabaseProxyFetch(appSupabaseProxyConfig(SUPABASE, PROXY))!;
            const res = await proxyFetch(`${SUPABASE}/rest/v1/services`);
            expect(res.status).toBe(200);
        } finally {
            global.fetch = realFetch;
        }
        expect(base.mock.calls.map(([url]) => url)).toEqual([HEALTH, `${PROXY}/rest/v1/services`, `${SUPABASE}/rest/v1/services`]);
    });
});
