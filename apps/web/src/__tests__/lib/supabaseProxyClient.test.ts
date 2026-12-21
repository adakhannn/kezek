import {
    createSupabaseProxyFetch,
    resetSupabaseRoutesForTests,
    resolveSupabaseProxyConfig,
    SUPABASE_DIRECT_RECHECK_MS,
    supabaseRouteState,
    toDisplayStorageUrl,
    toProxiedSupabaseUrl,
} from '@shared-client/supabaseProxy';

import { browserSupabaseClientOptions, browserSupabaseProxyConfig, displayAvatarUrl } from '@/lib/supabaseProxyClient';

const SUPABASE = 'https://project-ref.supabase.co';
const SITE = 'https://kezek.vercel.app';
const config = resolveSupabaseProxyConfig(SUPABASE, `${SITE}/sb/`)!;

describe('proxy configuration', () => {
    test('off when the proxy URL is unset, blank or invalid', () => {
        expect(resolveSupabaseProxyConfig(SUPABASE, undefined)).toBeNull();
        expect(resolveSupabaseProxyConfig(SUPABASE, '  ')).toBeNull();
        expect(resolveSupabaseProxyConfig(SUPABASE, 'ftp://x/sb')).toBeNull();
        expect(resolveSupabaseProxyConfig(SUPABASE, `${SITE}/sb?x=1`)).toBeNull();
        expect(resolveSupabaseProxyConfig(SUPABASE, SUPABASE)).toBeNull();
        expect(resolveSupabaseProxyConfig(undefined, `${SITE}/sb`)).toBeNull();
    });

    test('a relative proxy URL needs the page origin (off in server rendering)', () => {
        expect(resolveSupabaseProxyConfig(SUPABASE, '/sb', null)).toBeNull();
        expect(resolveSupabaseProxyConfig(SUPABASE, '/sb', SITE)).toEqual({ supabaseOrigin: SUPABASE, proxyBase: `${SITE}/sb` });
        expect(resolveSupabaseProxyConfig(SUPABASE, '//evil.example/sb', SITE)).toBeNull();
    });

    test('browser config reads NEXT_PUBLIC_SUPABASE_PROXY_URL; unset in this test run means off', () => {
        expect(process.env.NEXT_PUBLIC_SUPABASE_PROXY_URL).toBeUndefined();
        expect(browserSupabaseProxyConfig()).toBeNull();
        expect(browserSupabaseClientOptions()).toBeUndefined();
        expect(browserSupabaseProxyConfig(SUPABASE, '/sb', SITE)).toEqual({ supabaseOrigin: SUPABASE, proxyBase: `${SITE}/sb` });
        expect(typeof browserSupabaseClientOptions(config)?.global.fetch).toBe('function');
    });
});

describe('URL rewrite', () => {
    test.each([
        [`${SUPABASE}/rest/v1/bookings?select=*`, `${SITE}/sb/rest/v1/bookings?select=*`],
        [`${SUPABASE}/auth/v1/token?grant_type=refresh_token`, `${SITE}/sb/auth/v1/token?grant_type=refresh_token`],
        [`${SUPABASE}/storage/v1/object/public/avatars/1.jpg`, `${SITE}/sb/storage/v1/object/public/avatars/1.jpg`],
    ])('%s -> proxy', (from, to) => {
        expect(toProxiedSupabaseUrl(from, config)).toBe(to);
    });

    test.each([
        `${SUPABASE}/functions/v1/x`,
        `${SUPABASE}.evil.example/rest/v1/x`,
        'https://other.supabase.co/rest/v1/x',
        `${SITE}/api/x`,
        'https://t.me/i/userpic/1.jpg',
    ])('unchanged: %s', (url) => {
        expect(toProxiedSupabaseUrl(url, config)).toBe(url);
    });

    test('proxy off: every URL unchanged', () => {
        expect(toProxiedSupabaseUrl(`${SUPABASE}/rest/v1/x`, null)).toBe(`${SUPABASE}/rest/v1/x`);
    });
});

const HEALTH = `${SUPABASE}/auth/v1/health`;
type Call = [RequestInfo | URL, RequestInit | undefined];

/** The network: the project answers unless `blocked`; the proxy answers; `overrides` answer first, in order. */
function network({ blocked = false }: { blocked?: boolean } = {}) {
    const state = { blocked };
    const base = jest.fn<Promise<Response>, Call>(async (input) => {
        const url = String(input);
        if (url.startsWith(SUPABASE) && state.blocked) throw new TypeError('Network request failed');
        return new Response('{}');
    });
    const urls = () => base.mock.calls.map(([url]) => String(url));
    return { base, state, urls, fetch: base as unknown as typeof fetch };
}

beforeEach(() => resetSupabaseRoutesForTests());

describe('createSupabaseProxyFetch (direct first, audit A3)', () => {
    test('proxy off: the base fetch itself, untouched; creating one sends nothing', () => {
        const net = network();
        expect(createSupabaseProxyFetch(null, net.fetch)).toBe(net.fetch);
        createSupabaseProxyFetch(config, net.fetch);
        expect(net.base).not.toHaveBeenCalled();
    });

    test('reachable: one check, then every request goes to Supabase itself', async () => {
        const net = network();
        const proxied = createSupabaseProxyFetch(config, net.fetch);
        const init = { method: 'POST', headers: { apikey: 'anon' }, body: '{}' };
        await proxied(`${SUPABASE}/auth/v1/otp`, init);
        await proxied(new URL(`${SUPABASE}/rest/v1/x`));
        await proxied(`${SUPABASE}/functions/v1/f`);
        expect(net.urls()).toEqual([HEALTH, `${SUPABASE}/auth/v1/otp`, `${SUPABASE}/rest/v1/x`, `${SUPABASE}/functions/v1/f`]);
        expect(net.base.mock.calls[0][1]).toMatchObject({ mode: 'no-cors', cache: 'no-store' });
        expect(net.base.mock.calls[1][1]).toBe(init);
        expect(supabaseRouteState(config)).toBe('direct');
        expect(toDisplayStorageUrl(`${SUPABASE}/storage/v1/object/public/a.jpg`, config)).toBe(`${SUPABASE}/storage/v1/object/public/a.jpg`);
    });

    test('blocked: reads, writes and photos go through the proxy; functions stay direct', async () => {
        const net = network({ blocked: true });
        const proxied = createSupabaseProxyFetch(config, net.fetch);
        const init = { method: 'POST', body: '{}' };
        expect((await proxied(`${SUPABASE}/auth/v1/otp`, init)).status).toBe(200);
        await proxied(`${SUPABASE}/rest/v1/x`);
        expect(net.urls()).toEqual([HEALTH, `${SITE}/sb/auth/v1/otp`, `${SITE}/sb/rest/v1/x`]);
        expect(net.base.mock.calls[1][1]).toBe(init);
        expect(toDisplayStorageUrl(`${SUPABASE}/storage/v1/object/public/a.jpg`, config)).toBe(`${SITE}/sb/storage/v1/object/public/a.jpg`);
        await expect(proxied(`${SUPABASE}/functions/v1/f`)).rejects.toThrow('Network request failed');
    });

    test('no answer within the check timeout counts as blocked', async () => {
        jest.useFakeTimers();
        try {
            const base = jest.fn<Promise<Response>, Call>((input) => (String(input) === HEALTH
                ? new Promise<Response>(() => undefined)
                : Promise.resolve(new Response('{}'))));
            const request = createSupabaseProxyFetch(config, base as unknown as typeof fetch)(`${SUPABASE}/rest/v1/x`);
            await jest.advanceTimersByTimeAsync(4000);
            await request;
            expect(base.mock.calls.map(([url]) => String(url))).toEqual([HEALTH, `${SITE}/sb/rest/v1/x`]);
        } finally {
            jest.useRealTimers();
        }
    });

    test('on the proxy, the direct address is checked again in the background every 10 minutes', async () => {
        let clock = 0;
        const net = network({ blocked: true });
        const proxied = createSupabaseProxyFetch(config, net.fetch, { now: () => clock });
        await proxied(`${SUPABASE}/rest/v1/a`);
        net.state.blocked = false;
        clock = SUPABASE_DIRECT_RECHECK_MS - 1;
        await proxied(`${SUPABASE}/rest/v1/b`);
        clock = SUPABASE_DIRECT_RECHECK_MS;
        await proxied(`${SUPABASE}/rest/v1/c`); // still the proxy: the check runs beside it
        await proxied(`${SUPABASE}/rest/v1/d`);
        expect(net.urls()).toEqual([
            HEALTH, `${SITE}/sb/rest/v1/a`, `${SITE}/sb/rest/v1/b`, HEALTH, `${SITE}/sb/rest/v1/c`, `${SUPABASE}/rest/v1/d`,
        ]);
    });

    test('blocked mid-session: a read moves to the proxy, a write is not repeated', async () => {
        const net = network();
        const proxied = createSupabaseProxyFetch(config, net.fetch);
        await proxied(`${SUPABASE}/rest/v1/a`);
        net.state.blocked = true;
        expect((await proxied(`${SUPABASE}/rest/v1/b`)).status).toBe(200);
        expect(net.urls().slice(2)).toEqual([`${SUPABASE}/rest/v1/b`, HEALTH, `${SITE}/sb/rest/v1/b`]);

        resetSupabaseRoutesForTests();
        const again = network();
        const writer = createSupabaseProxyFetch(config, again.fetch);
        await writer(`${SUPABASE}/rest/v1/a`);
        again.state.blocked = true;
        await expect(writer(`${SUPABASE}/rest/v1/x`, { method: 'POST', body: '{}' })).rejects.toThrow('Network request failed');
        expect(again.urls().slice(2)).toEqual([`${SUPABASE}/rest/v1/x`, HEALTH]);
        // The next request goes to the proxy at once.
        await writer(`${SUPABASE}/rest/v1/y`, { method: 'POST', body: '{}' });
        expect(again.urls().at(-1)).toBe(`${SITE}/sb/rest/v1/y`);
    });

    test('a blip while the address is reachable fails the read as before', async () => {
        const net = network();
        const proxied = createSupabaseProxyFetch(config, net.fetch);
        await proxied(`${SUPABASE}/rest/v1/a`);
        net.base.mockRejectedValueOnce(new TypeError('Network request failed'));
        await expect(proxied(`${SUPABASE}/rest/v1/b`)).rejects.toThrow('Network request failed');
        expect(net.urls().slice(2)).toEqual([`${SUPABASE}/rest/v1/b`, HEALTH]);
        expect(supabaseRouteState(config)).toBe('direct');
    });

    test('server says the proxy is off: this and later requests go direct', async () => {
        const net = network({ blocked: true });
        const proxied = createSupabaseProxyFetch(config, net.fetch);
        await proxied(`${SUPABASE}/rest/v1/a`);
        net.base.mockResolvedValueOnce(new Response(null, { status: 404, headers: { 'x-kezek-sb-proxy': 'disabled' } }));
        net.state.blocked = false;
        const res = await proxied(`${SUPABASE}/auth/v1/otp`, { method: 'POST', body: '{}' });
        expect(res.status).toBe(200);
        await proxied(`${SUPABASE}/rest/v1/x`);
        expect(net.urls().slice(2)).toEqual([`${SITE}/sb/auth/v1/otp`, `${SUPABASE}/auth/v1/otp`, `${SUPABASE}/rest/v1/x`]);
    });

    test('a plain 404 through the proxy is returned as is', async () => {
        const net = network({ blocked: true });
        const proxied = createSupabaseProxyFetch(config, net.fetch);
        await proxied(`${SUPABASE}/rest/v1/a`);
        net.base.mockResolvedValueOnce(new Response('{}', { status: 404 }));
        expect((await proxied(`${SUPABASE}/rest/v1/missing`)).status).toBe(404);
        expect(net.base).toHaveBeenCalledTimes(3);
    });

    test('a caller abort (timeout) is not retried', async () => {
        const net = network();
        const proxied = createSupabaseProxyFetch(config, net.fetch);
        await proxied(`${SUPABASE}/rest/v1/a`);
        net.base.mockRejectedValueOnce(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        await expect(proxied(`${SUPABASE}/rest/v1/x`)).rejects.toThrow('aborted');
        expect(net.base).toHaveBeenCalledTimes(3);
    });
});

describe('displayAvatarUrl', () => {
    const photo = `${SUPABASE}/storage/v1/object/public/avatars/staff/1.jpg`;

    test('proxy off (this test run): the stored URL unchanged', () => {
        expect(displayAvatarUrl(photo)).toBe(photo);
        expect(displayAvatarUrl(null)).toBeNull();
    });

    test('proxy on, nothing checked yet (server rendering) or reachable: the stored URL unchanged', () => {
        expect(displayAvatarUrl(photo, SUPABASE, '/sb')).toBe(photo);
    });

    test('proxy on and the direct address blocked here: a same-origin path or the proxy address', async () => {
        await createSupabaseProxyFetch(config, network({ blocked: true }).fetch)(`${SUPABASE}/rest/v1/x`);
        expect(displayAvatarUrl(photo, SUPABASE, '/sb')).toBe('/sb/storage/v1/object/public/avatars/staff/1.jpg');
        expect(displayAvatarUrl(photo, SUPABASE, `${SITE}/sb`)).toBe(`${SITE}/sb/storage/v1/object/public/avatars/staff/1.jpg`);
    });

    test('photos elsewhere and local previews are untouched', () => {
        expect(displayAvatarUrl('blob:https://kezek.vercel.app/1', SUPABASE, '/sb')).toBe('blob:https://kezek.vercel.app/1');
        expect(displayAvatarUrl('https://t.me/i/userpic/1.jpg', SUPABASE, '/sb')).toBe('https://t.me/i/userpic/1.jpg');
    });
});
