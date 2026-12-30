/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';

import { ME, STRANGER, cookieOf, sessionOf } from '@/__tests__/helpers/heldSession';

const getSession = jest.fn();
const createServerClient = jest.fn(() => ({ auth: { getSession } }));

jest.mock('@supabase/ssr', () => ({ ...jest.requireActual('@supabase/ssr'), createServerClient: (...args: unknown[]) => createServerClient(...(args as [])) }));
jest.mock('@/lib/env', () => ({ getSupabaseUrl: () => 'https://x.supabase.co', getSupabaseAnonKey: () => 'anon' }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));

import { config, middleware } from '@/middleware';
import { viewerToText } from '@/lib/viewerMemory';

function matches(path: string, userAgent = 'Mozilla/5.0'): boolean {
    return config.matcher.some((rule) => {
        if (typeof rule === 'string') return new RegExp(`^${rule}$`).test(path);
        return rule.source === path && rule.has.every(({ value }) => new RegExp(`^${value}$`).test(userAgent));
    });
}

describe('middleware (audit A2: fewer paid runs)', () => {
    beforeEach(() => {
        getSession.mockReset().mockResolvedValue({ data: { session: null }, error: null });
        createServerClient.mockClear();
    });

    test('a visitor without a session gets the headers and no Supabase call', async () => {
        const response = await middleware(new NextRequest('https://kezek.test/b/salon'));
        expect(createServerClient).not.toHaveBeenCalled();
        expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    });

    // The client of the test has no other method: getUser() or getClaims() would be a request to Supabase Auth on every page (B-102).
    test('a signed-in visitor has the session refreshed when it is about to end, and nothing else is asked', async () => {
        const req = new NextRequest('https://kezek.test/dashboard', {
            headers: { cookie: 'sb-abc-auth-token=xyz' },
        });
        const response = await middleware(req);
        expect(createServerClient).toHaveBeenCalledTimes(1);
        expect(getSession).toHaveBeenCalledTimes(1);
        expect(response.headers.get('set-cookie')).toBeNull();
    });

    test('a refreshed session reaches both the page and the browser', async () => {
        const req = new NextRequest('https://kezek.test/dashboard', { headers: { cookie: 'sb-abc-auth-token=old' } });
        getSession.mockImplementationOnce(async () => {
            const [, , options] = createServerClient.mock.calls[0] as unknown as [string, string, { cookies: { setAll: (cookies: unknown[]) => void } }];
            options.cookies.setAll([{ name: 'sb-abc-auth-token', value: 'new', options: { path: '/' } }]);
            return { data: { session: {} }, error: null };
        });
        const response = await middleware(req);
        expect(response.headers.get('set-cookie')).toContain('sb-abc-auth-token=new');
        expect(req.cookies.get('sb-abc-auth-token')?.value).toBe('new');
    });

    test('a refresh token that is no longer accepted: the stale cookies are removed', async () => {
        getSession.mockResolvedValueOnce({ data: { session: null }, error: { code: 'refresh_token_not_found', message: 'Invalid Refresh Token' } });
        const response = await middleware(new NextRequest('https://kezek.test/dashboard', { headers: { cookie: 'sb-abc-auth-token=xyz' } }));
        expect(response.headers.get('set-cookie')).toMatch(/sb-abc-auth-token=;.*Max-Age=0/);
        expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    });

    // supabase-js throws the session away for these as well, and the browser was told so: signed out while signed in (B-119).
    test.each([429, 409, 503])('Supabase Auth is busy (%i): the page is on, and the browser keeps the session', async (status) => {
        getSession.mockImplementationOnce(async () => {
            const [, , options] = createServerClient.mock.calls[0] as unknown as [string, string, { cookies: { setAll: (cookies: unknown[]) => void } }];
            options.cookies.setAll([{ name: 'sb-abc-auth-token', value: '', options: { path: '/', maxAge: 0 } }]);
            return { data: { session: null }, error: { name: 'AuthApiError', status, message: 'busy' } };
        });
        const req = new NextRequest('https://kezek.test/dashboard', { headers: { cookie: 'sb-abc-auth-token=xyz' } });
        const response = await middleware(req);
        expect(response.headers.get('set-cookie')).toBeNull();
        expect(req.cookies.get('sb-abc-auth-token')?.value).toBe('xyz');
        expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    });

    test('pages run the middleware; API, proxy and static files do not', () => {
        expect(matches('/')).toBe(true);
        expect(matches('/admin/api/analytics/launch')).toBe(true);
        expect(matches('/admin/api/analytics/track')).toBe(false);
        expect(matches('/b/salon')).toBe(true);
        expect(matches('/auth/callback-mobile')).toBe(true);
        for (const path of ['/api/health', '/sb/rest/v1/x', '/robots.txt', '/sitemap.xml', '/manifest.webmanifest', '/icon-192.png', '/fonts/a.woff2']) {
            expect(matches(path)).toBe(false);
        }
    });

    test('the uptime bot passes through, so the function stays started between visits', async () => {
        const bot = 'SentryUptimeBot/1.0 (+https://docs.sentry.io/)';
        expect(matches('/api/health', bot)).toBe(true);
        expect(matches('/api/bookings', bot)).toBe(false);
        await middleware(new NextRequest('https://kezek.test/api/health', { headers: { 'user-agent': bot } }));
        expect(createServerClient).not.toHaveBeenCalled();
    });
});

// Safari forgets in a week what a page has written with document.cookie; the server has laid a copy beside it (lib/keptCookies).
describe('a browser that has forgotten what the pages had written (B-118)', () => {
    const open = (path: string, cookie: string, dest: string | null = 'document') => middleware(new NextRequest(`https://kezek.test${path}`, { headers: { cookie, ...(dest ? { 'sec-fetch-dest': dest } : {}) } }));
    const sent = (response: Response) => response.headers.get('x-middleware-request-cookie') ?? '';

    test.each(['/', '/auth/sign-in'])('%s: finds it again before the page is drawn, and the browser gets it back', async (path) => {
        const response = await open(path, 'kezek_lang_kept=ky; kezek_audience=men; kezek_audience_kept=women');
        expect(sent(response)).toContain('kezek_lang=ky');
        // «Кому» was not forgotten: what the browser says counts, and the copy follows.
        expect(sent(response)).toContain('kezek_audience=men;');
        expect(response.headers.getSetCookie()).toEqual([
            expect.stringMatching(/^kezek_lang=ky; Path=\/;.*Max-Age=31536000;.*Secure; SameSite=lax$/),
            expect.stringMatching(/^kezek_audience_kept=men; Path=\/;.*Max-Age=31536000;.*Secure; HttpOnly; SameSite=lax$/),
        ]);
    });

    test('a language chosen before there were copies gets one', async () => {
        expect((await open('/', 'kezek_lang=ky')).headers.getSetCookie()).toEqual([expect.stringMatching(/^kezek_lang_kept=ky;/)]);
        expect((await open('/', 'kezek_lang=ky; kezek_lang_kept=ky')).headers.getSetCookie()).toEqual([]);
    });

    test('the language of the link wins over the one that was forgotten', async () => {
        const response = await open('/map?lang=en', 'kezek_lang_kept=ky');
        expect(sent(response)).toContain('kezek_lang=en');
        expect(response.headers.getSetCookie().map((cookie) => cookie.split(';')[0])).toEqual(['kezek_lang_kept=en', 'kezek_lang=en']);
    });

    test('inside an open tab nothing is brought back: a cookie that is missing there was taken away', async () => {
        for (const dest of ['empty', null]) expect((await open('/', 'kezek_audience_kept=women', dest)).headers.getSetCookie()).toEqual([]);
    });

    test('a header that was forgotten is remembered in time for the first words of the page', async () => {
        const memory = encodeURIComponent(viewerToText({ userId: ME, accountLabel: null, reminder: null, audience: null, roles: { hasDashboard: false, hasStaff: false, hasAdministrator: false, hasCabinet: true, hasAdmin: false } }));
        createServerClient.mockClear();
        const response = await open('/', `sb-x-auth-token=${cookieOf(sessionOf(ME, { endsIn: -1_000 }))}; kezek_viewer_kept=${memory}`);
        expect(createServerClient).not.toHaveBeenCalled();
        expect(response.headers.get('x-middleware-request-x-kezek-renewal-left')).toBe('1');
        expect(response.headers.getSetCookie().map((cookie) => cookie.split('=')[0])).toEqual(['kezek_viewer']);
    });
});

const memory = (userId: string) => encodeURIComponent(viewerToText({
    userId, accountLabel: 'Айгуль', reminder: null, audience: null,
    roles: { hasDashboard: true, hasStaff: false, hasAdministrator: false, hasCabinet: true, hasAdmin: false },
}));

describe('signing out on a shared browser', () => {
    const VISIT = `${ME}~${Math.ceil(Date.now() / 1000) + 7_200}`;
    /** A browser: it takes what the answers say; the scripts of its pages see all but the copies. */
    function browser() {
        const theirs = { kezek_viewer: memory(ME), kezek_visit_ahead: VISIT, kezek_audience: 'women', kezek_guest_visit: VISIT };
        const jar = new Map<string, string>([['sb-x-auth-token', cookieOf(sessionOf(ME))], ['kezek_staff_id', STRANGER], ...Object.entries({ kezek_lang: 'ky', ...theirs }).flatMap(([name, value]): [string, string][] => [[name, value], [`${name}_kept`, value]])]);
        const open = async (path: string) => {
            const response = await middleware(new NextRequest(`https://kezek.test${path}`, { headers: { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '), 'sec-fetch-dest': 'document' } }));
            for (const line of response.headers.getSetCookie()) {
                const [name, value] = line.split(';')[0].split('=');
                if (/Max-Age=0\b/.test(line)) jar.delete(name);
                else jar.set(name, value);
            }
            return { page: response.headers.get('x-middleware-request-cookie') ?? '' };
        };
        return { jar, open, scriptClears: () => { for (const name of [...jar.keys()]) if (!name.endsWith('_kept')) jar.delete(name); } };
    }

    test('the first answer forgets the person, for the page as well as for the browser: name, visits, «Кому», staff card, and every copy', async () => {
        const { jar, open } = browser();
        const { page } = await open('/auth/sign-out');
        // The session is ended by the page: it needs it for that.
        expect([...jar.keys()]).toEqual(['sb-x-auth-token', 'kezek_lang', 'kezek_lang_kept']);
        expect(page.split('; ').map((cookie) => cookie.split('=')[0])).toEqual(['sb-x-auth-token', 'kezek_lang', 'kezek_lang_kept']);
    });

    test('the answer of /api/auth/sign-out never came: the next page still brings back nothing but the language of the device', async () => {
        const { jar, open, scriptClears } = browser();
        await open('/auth/sign-out');
        scriptClears();
        const { page } = await open('/');
        expect([...jar.keys()].sort()).toEqual(['kezek_lang', 'kezek_lang_kept']);
        expect(page).not.toMatch(/viewer|visit|audience/);
    });

    test.each(['/auth/sign-in', '/auth/link'])('%s waits for the truth: the page is not told what the browser remembers, and the browser keeps it', async (path) => {
        const { jar, open } = browser();
        const { page } = await open(path);
        expect(page).not.toContain('kezek_viewer=');
        expect(jar.get('kezek_viewer')).toBe(memory(ME));
    });

    test('inside an open tab nothing is taken away: only the page itself signs out', async () => {
        const response = await middleware(new NextRequest('https://kezek.test/auth/sign-out', { headers: { cookie: 'kezek_audience=women', 'sec-fetch-dest': 'empty' } }));
        expect(response.headers.getSetCookie()).toEqual([]);
    });
});

describe('a page opened by somebody whom the browser remembers (W-007)', () => {
    const HOUR = 60 * 60_000;
    /** The page is told by a header of its request; next/server carries those in headers of the answer. */
    const renewalLeft = (response: Response) => response.headers.get('x-middleware-request-x-kezek-renewal-left');
    async function open(path: string, { endsIn = -HOUR, remembered = ME as string | null, dest = 'document' as string | null, method = 'GET' } = {}) {
        const kept = remembered ? ['kezek_viewer', 'kezek_viewer_kept'].map((name) => `${name}=${memory(remembered)}`) : [];
        const cookie = [`sb-x-auth-token=${cookieOf(sessionOf(ME, { endsIn }))}`, ...kept].join('; ');
        return middleware(new NextRequest(`https://kezek.test${path}`, { method, headers: { cookie, ...(dest ? { 'sec-fetch-dest': dest } : {}) } }));
    }

    beforeEach(() => {
        getSession.mockReset().mockResolvedValue({ data: { session: null }, error: null });
        createServerClient.mockClear();
    });

    test.each(['/', '/b/salon', '/dashboard', '/cabinet/bookings'])('%s is not held up for a session that has run out: the page asks for it itself', async (path) => {
        const response = await open(path);
        expect(createServerClient).not.toHaveBeenCalled();
        expect(renewalLeft(response)).toBe('1');
        expect(response.headers.get('set-cookie')).toBeNull();
        expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    });

    test('a session that is still good leaves nothing to ask for', async () => {
        const response = await open('/', { endsIn: HOUR });
        expect(createServerClient).not.toHaveBeenCalled();
        expect(renewalLeft(response)).toBeNull();
    });

    test.each<[string, string, Parameters<typeof open>[1]]>([
        ['nothing is remembered', '/', { remembered: null }],
        ['another person is remembered', '/', { remembered: STRANGER }],
        ['the tab is open and asks for the next page', '/dashboard', { dest: 'empty' }],
        ['the browser does not say what it loads', '/', { dest: null }],
        ['something is sent', '/', { method: 'POST' }],
        // The session is about to end or to change: an answer on its way must not bring the former one back.
        ['signing out', '/auth/sign-out', {}],
        ['linking an account', '/auth/link', {}],
    ])('%s: the session is renewed before the page', async (_name, path, options) => {
        const response = await open(path, options);
        expect(getSession).toHaveBeenCalledTimes(1);
        expect(renewalLeft(response)).toBeNull();
    });
});
