/**
 * @jest-environment node
 *
 * kezek.vercel.app was the address of the site until 27 December 2026. Its pages lead to kelchi.kg; what the installed
 * app, the timers, Telegram, Meta and Android use there keeps answering (docs/DOMAIN_LOSS_RUNBOOK.md).
 * The links given to clients before 30 December 2026 led to the booking form: they go to the page of the business.
 */
import { compile, pathToRegexp } from 'next/dist/compiled/path-to-regexp';
import { matchHas } from 'next/dist/shared/lib/router/utils/prepare-destination';

jest.mock('@sentry/nextjs', () => ({ withSentryConfig: (config: unknown) => config }));

type Condition = NonNullable<Parameters<typeof matchHas>[2]>;
type Redirect = { source: string; destination: string; permanent: boolean; has?: Condition; missing?: Condition };

async function redirects(): Promise<[formerHost: Redirect, formWithoutService: Redirect]> {
    const config = (await import('../../../next.config')).default as { redirects: () => Promise<Redirect[]> };
    const rules = await config.redirects();
    expect(rules).toHaveLength(2);
    return rules as [Redirect, Redirect];
}

const found = ({ source }: Redirect, path: string) => pathToRegexp(source, [], { strict: true, sensitive: false, delimiter: '/' }).exec(path);

/** Where a path of the old host leads; null = the old host answers itself. */
async function leadsTo(path: string): Promise<string | null> {
    const [rule] = await redirects();
    const match = found(rule, path);
    if (!match) return null;
    const target = new URL(rule.destination);
    return target.origin + compile(target.pathname, { validate: false })({ page: match[1] });
}

test('only the former address is redirected, and not for good', async () => {
    expect((await redirects())[0]).toMatchObject({ has: [{ type: 'host', value: 'kezek.vercel.app' }], permanent: false });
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

/** Where the form leads; null = it opens. Next adds the branch and the master of the address itself. */
async function formLeadsTo(address: string): Promise<string | null> {
    const [, rule] = await redirects();
    const { pathname, searchParams } = new URL(address, 'https://kelchi.kg');
    const match = found(rule, pathname);
    if (!match || !matchHas({ headers: {} } as Parameters<typeof matchHas>[0], Object.fromEntries(searchParams), rule.has, rule.missing)) return null;
    return compile(rule.destination)({ slug: match[1] });
}

test.each(['/b/salon/booking', '/b/salon/booking?branch=1', '/b/salon/booking?branch=1&staff=2&step=3'])('the form %s, without a service, leads to the page of the business', async (address) => {
    expect(await formLeadsTo(address)).toBe('/b/salon');
});

test.each(['/b/salon/booking?service=1', '/b/salon/booking?branch=1&service=2&service=3&step=4', '/b/salon', '/b/salon/queue', '/booking/1'])('%s opens as it is', async (address) => {
    expect(await formLeadsTo(address)).toBeNull();
});
