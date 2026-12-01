/**
 * @jest-environment node
 *
 * The response headers of next.config.ts (security package 3B, docs/SECURITY_HEADERS.md): the CSP keeps
 * every host the browser really loads (Turnstile, Telegram widget, Yandex Maps, Supabase, Sentry) and
 * the framing, form and plugin restrictions; middleware sets the same non-CSP values.
 */
import { NextResponse } from 'next/server';

jest.mock('@sentry/nextjs', () => ({ withSentryConfig: (config: unknown) => config }));

type Header = { key: string; value: string };

async function configHeaders(): Promise<Record<string, string>> {
    const config = (await import('../../../next.config')).default as { headers: () => Promise<{ source: string; headers: Header[] }[]> };
    const rules = await config.headers();
    const all = rules.find((rule) => rule.source === '/:path*');
    return Object.fromEntries((all?.headers ?? []).map((h) => [h.key, h.value]));
}

function directives(csp: string): Record<string, string[]> {
    return Object.fromEntries(csp.split(';').map((part) => part.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));
}

describe('security headers', () => {
    test('CSP restricts plugins, base, forms and framing', async () => {
        const csp = directives((await configHeaders())['Content-Security-Policy']);

        expect(csp['object-src']).toEqual(["'none'"]);
        expect(csp['base-uri']).toEqual(["'self'"]);
        expect(csp['form-action']).toEqual(["'self'"]);
        expect(csp['frame-ancestors']).toEqual(["'none'"]);
        expect(csp['upgrade-insecure-requests']).toEqual([]);
        expect(csp['default-src']).toEqual(["'self'"]);
    });

    test('CSP keeps the hosts the browser loads', async () => {
        const csp = directives((await configHeaders())['Content-Security-Policy']);

        expect(csp['script-src']).toEqual(expect.arrayContaining([
            'https://challenges.cloudflare.com', 'https://telegram.org', 'https://api-maps.yandex.ru', 'https://yastatic.net',
        ]));
        expect(csp['frame-src']).toEqual(expect.arrayContaining(['https://challenges.cloudflare.com', 'https://oauth.telegram.org']));
        expect(csp['connect-src']).toEqual(expect.arrayContaining([
            'https://*.supabase.co', 'wss://*.supabase.co', 'https://*.ingest.sentry.io', 'https://*.sentry.io',
            'https://www.cloudflare.com', 'https://log.api-maps.yandex.ru',
        ]));
    });

    test('server-only APIs are not reachable from the page', async () => {
        const csp = directives((await configHeaders())['Content-Security-Policy']);

        expect(csp['connect-src']).not.toEqual(expect.arrayContaining(['https://graph.facebook.com']));
        expect(csp['connect-src']).not.toEqual(expect.arrayContaining(['https://api.telegram.org']));
        expect(csp['frame-src']).not.toEqual(expect.arrayContaining(['https://www.google.com']));
    });

    test('framing is denied and the legacy XSS auditor is off, in the config and the middleware', async () => {
        const headers = await configHeaders();
        expect(headers['X-Frame-Options']).toBe('DENY');
        expect(headers['X-XSS-Protection']).toBe('0');
        expect(headers['X-Content-Type-Options']).toBe('nosniff');

        // A page request whose Supabase configuration is unusable still gets the headers.
        jest.doMock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));
        jest.doMock('@/lib/env', () => ({
            getSupabaseUrl: () => { throw new Error('not configured'); },
            getSupabaseAnonKey: () => 'anon',
        }));
        const { middleware } = await import('@/middleware');
        const { NextRequest } = await import('next/server');
        const response = await middleware(new NextRequest('https://kezek.test/'));
        expect(response).toBeInstanceOf(NextResponse);
        expect(response.headers.get('X-Frame-Options')).toBe('DENY');
        expect(response.headers.get('X-XSS-Protection')).toBe('0');
    });
});
