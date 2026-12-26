/**
 * @jest-environment node
 *
 * kezek.vercel.app was the address of the site until 27 December 2026. Its pages lead to kelchi.kg; what the installed
 * app, the timers, Telegram, Meta and Android use there keeps answering (docs/DOMAIN_LOSS_RUNBOOK.md).
 */
import { compile, pathToRegexp } from 'next/dist/compiled/path-to-regexp';

jest.mock('@sentry/nextjs', () => ({ withSentryConfig: (config: unknown) => config }));

type Redirect = { source: string; destination: string; permanent: boolean; has: { type: string; value: string }[] };

async function redirectOfTheFormerHost(): Promise<Redirect> {
    const config = (await import('../../../next.config')).default as { redirects: () => Promise<Redirect[]> };
    const [rule, ...others] = await config.redirects();
    expect(others).toEqual([]);
    return rule;
}

/** Where a path of the old host leads; null = the old host answers itself. */
async function leadsTo(path: string): Promise<string | null> {
    const { source, destination } = await redirectOfTheFormerHost();
    const found = pathToRegexp(source, [], { strict: true, sensitive: false, delimiter: '/' }).exec(path);
    if (!found) return null;
    const target = new URL(destination);
    return target.origin + compile(target.pathname, { validate: false })({ page: found[1] });
}

test('only the former address is redirected, and not for good', async () => {
    expect(await redirectOfTheFormerHost()).toMatchObject({ has: [{ type: 'host', value: 'kezek.vercel.app' }], permanent: false });
});

test.each([
    '/', '/b/salon', '/b/salon/booking', '/booking/7d9f1c2e-3b4a-4c5d-8e6f-0a1b2c3d4e5f', '/r/token', '/rr/token', '/q/AB2CD3EF4G',
    '/invite', '/privacy', '/business', '/pricing', '/reception', '/auth/sign-in', '/auth/handoff', '/cabinet/profile', '/dashboard/finance',
    '/admin/billing', '/api-docs', '/sbor',
])('the page %s leads to the new address', async (path) => {
    expect(await leadsTo(path)).toBe(`https://kelchi.kg${path}`);
});

test.each([
    '/api/health', '/api/cron/close-shifts', '/api/webhooks/telegram', '/api/webhooks/whatsapp', '/api/auth/yandex/start', '/api/auth/mobile-exchange',
    '/admin/api/analytics/track', '/dashboard/api/role-applications', '/sb/rest/v1/bookings', '/_next/static/chunks/main.js',
    '/.well-known/assetlinks.json', '/auth/callback', '/auth/callback/google', '/auth/callback-yandex', '/auth/callback-mobile',
    '/booking/7d9f1c2e-3b4a-4c5d-8e6f-0a1b2c3d4e5f/cancel', '/icon-192.png', '/robots.txt', '/manifest.webmanifest',
])('%s keeps answering at the former address', async (path) => {
    expect(await leadsTo(path)).toBeNull();
});
