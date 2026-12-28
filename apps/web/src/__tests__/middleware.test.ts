/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';

const getSession = jest.fn();
const createServerClient = jest.fn(() => ({ auth: { getSession } }));

jest.mock('@supabase/ssr', () => ({ createServerClient: (...args: unknown[]) => createServerClient(...(args as [])) }));
jest.mock('@/lib/env', () => ({ getSupabaseUrl: () => 'https://x.supabase.co', getSupabaseAnonKey: () => 'anon' }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));

import { config, middleware } from '@/middleware';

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
