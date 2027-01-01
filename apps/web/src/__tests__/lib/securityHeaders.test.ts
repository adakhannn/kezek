/**
 * @jest-environment node
 *
 * The response headers of next.config.ts (security package 3B, docs/SECURITY_HEADERS.md): the CSP keeps
 * every host the browser really loads (Turnstile, Telegram widget, the map data, Supabase, Sentry) and
 * the framing, form and plugin restrictions; middleware sets the same non-CSP values.
 */
import { MAP_LIBRARY_PATH, MAP_TILES_URL } from '@shared-client/mapStyle';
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
            'https://challenges.cloudflare.com', 'https://telegram.org',
        ]));
        expect(csp['frame-src']).toEqual(expect.arrayContaining(['https://challenges.cloudflare.com', 'https://oauth.telegram.org']));
        expect(csp['connect-src']).toEqual(expect.arrayContaining([
            'https://*.supabase.co', 'wss://*.supabase.co', 'https://*.ingest.sentry.io', 'https://*.sentry.io',
            'https://www.cloudflare.com', new URL(MAP_TILES_URL).origin,
        ]));
        // The map is drawn by a file of our own (docs/MAP.md); the sign-in through Yandex is a page of its own.
        expect(JSON.stringify(csp)).not.toContain('yandex');
    });

    test('the library of the map is kept by the browser, and the half that runs apart may fetch the map from wherever it moves to', async () => {
        const config = (await import('../../../next.config')).default as { headers: () => Promise<{ source: string; headers: Header[] }[]> };
        const rules = await config.headers();
        const at = rules.findIndex(({ source }) => source === '/vendor/:path*');
        const headers = Object.fromEntries(rules[at].headers.map((h) => [h.key, h.value]));
        // Of two rules for one address the last one counts.
        expect(at).toBeGreaterThan(rules.findIndex(({ source }) => source === '/:path*'));
        expect(headers['Cache-Control']).toBe('public, max-age=86400, stale-while-revalidate=31536000');
        // No host by name: this policy lives in the browsers of people for as long as the file does.
        expect(directives(headers['Content-Security-Policy'])).toEqual({ 'default-src': ["'none'"], 'script-src': ["'self'"], 'connect-src': ['https:'] });
        expect(MAP_LIBRARY_PATH).toMatch(/^\/vendor\/maplibre-gl\/\d+\.\d+\.\d+$/);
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
