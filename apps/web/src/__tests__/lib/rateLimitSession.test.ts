/**
 * Per-session limits behind a shared address (CGNAT), security package 3B: signed-in requests on a
 * `perSession` route get their own budget plus a ×20 per-address backstop; anonymous requests and the
 * `auth` preset stay per address.
 */
jest.mock('@/lib/env', () => ({ getUpstashRedisUrl: jest.fn(() => undefined), getUpstashRedisToken: jest.fn(() => undefined) }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn() }));

import {
    __resetRateLimitMemoryForTests,
    checkRateLimit,
    getSessionRateLimitKey,
    RateLimitConfigs,
    SESSION_INGRESS_MULTIPLIER,
} from '@/lib/rateLimit';

const NAT = '198.51.100.7';
const token = (n: number) => `eyJhbGciOiJIUzI1NiJ9.session-${n}.signature-padding`;
const req = (headers: Record<string, string> = {}, ip = NAT) =>
    new Request('https://example.com/api/x', { method: 'POST', headers: { 'x-real-ip': ip, ...headers } });
const bearer = (n: number, ip = NAT) => req({ authorization: `Bearer ${token(n)}` }, ip);
const cookie = (n: number) => req({ cookie: `kezek_lang=ky; sb-abcdef-auth-token.0=${token(n)}; sb-abcdef-auth-token.1=tail-${n}-xxxxxxxxxxxxxxxxxxxx` });

const originalHeader = process.env.RATE_LIMIT_TRUSTED_IP_HEADER;
beforeEach(() => {
    __resetRateLimitMemoryForTests();
    process.env.RATE_LIMIT_TRUSTED_IP_HEADER = 'x-real-ip';
});
afterAll(() => {
    if (originalHeader === undefined) delete process.env.RATE_LIMIT_TRUSTED_IP_HEADER;
    else process.env.RATE_LIMIT_TRUSTED_IP_HEADER = originalHeader;
});

async function drain(make: () => Request, config: Parameters<typeof checkRateLimit>[1], route: string, times: number) {
    const results: boolean[] = [];
    for (let i = 0; i < times; i++) results.push((await checkRateLimit(make(), config, route)).success);
    return results;
}

describe('getSessionRateLimitKey', () => {
    test('hashes a Bearer token or the Supabase auth cookies, nothing else', () => {
        expect(getSessionRateLimitKey(bearer(1))).toMatch(/^[0-9a-f]{64}$/);
        expect(getSessionRateLimitKey(bearer(1))).toBe(getSessionRateLimitKey(bearer(1)));
        expect(getSessionRateLimitKey(bearer(1))).not.toBe(getSessionRateLimitKey(bearer(2)));
        expect(getSessionRateLimitKey(cookie(1))).toMatch(/^[0-9a-f]{64}$/);
        expect(getSessionRateLimitKey(cookie(1))).not.toBe(getSessionRateLimitKey(cookie(2)));
        // The raw credential never is the key.
        expect(getSessionRateLimitKey(bearer(1))).not.toContain('session-1');
    });

    test('no session: no cookie, other cookies only, the PKCE verifier, a too short or malformed header', () => {
        expect(getSessionRateLimitKey(req())).toBeUndefined();
        expect(getSessionRateLimitKey(req({ cookie: 'kezek_lang=ru; theme=dark' }))).toBeUndefined();
        expect(getSessionRateLimitKey(req({ cookie: `sb-abcdef-auth-token-code-verifier=${token(1)}` }))).toBeUndefined();
        expect(getSessionRateLimitKey(req({ authorization: 'Bearer short' }))).toBeUndefined();
        expect(getSessionRateLimitKey(req({ authorization: `Basic ${token(1)}` }))).toBeUndefined();
    });
});

describe('perSession limits behind one address', () => {
    test('people signed in behind one CGNAT address each get the full budget', async () => {
        const config = RateLimitConfigs.critical; // 5/min per session
        for (let user = 0; user < 10; user++) {
            expect(await drain(() => bearer(user), config, '/api/cgnat', 5)).toEqual([true, true, true, true, true]);
        }
        expect((await checkRateLimit(bearer(0), config, '/api/cgnat')).success).toBe(false);
        // The website's cookie session counts the same way.
        expect(await drain(() => cookie(1), config, '/api/cgnat', 6)).toEqual([true, true, true, true, true, false]);
    });

    test('the address backstop is ×20 of the session budget, so made-up credentials stay bounded', async () => {
        const config = { maxRequests: 2, windowMs: 60000, perSession: true };
        const backstop = config.maxRequests * SESSION_INGRESS_MULTIPLIER;
        let accepted = 0;
        for (let n = 0; n < backstop + 10; n++) {
            if ((await checkRateLimit(bearer(1000 + n), config, '/api/backstop')).success) accepted++;
        }
        expect(accepted).toBe(backstop);
        // Another address is not affected.
        expect((await checkRateLimit(bearer(5000, '203.0.113.9'), config, '/api/backstop')).success).toBe(true);
    });

    test('anonymous requests keep the plain per-address budget, separate from the signed-in backstop', async () => {
        const config = RateLimitConfigs.critical;
        expect(await drain(() => req(), config, '/api/anon', 6)).toEqual([true, true, true, true, true, false]);
        expect((await checkRateLimit(bearer(1), config, '/api/anon')).success).toBe(true);
    });

    test('the auth preset (OTP, sign-in) stays per address even with a session', async () => {
        const config = RateLimitConfigs.auth;
        expect(config).not.toHaveProperty('perSession');
        expect(await drain(() => bearer(1), config, '/api/otp', 5)).toEqual([true, true, true, true, true]);
        expect((await checkRateLimit(bearer(2), config, '/api/otp')).success).toBe(false);
    });

    test('a verified identifier wins over the session key', async () => {
        const config = { ...RateLimitConfigs.normal, maxRequests: 1, identifier: 'user:1' };
        expect((await checkRateLimit(bearer(1), config, '/api/verified')).success).toBe(true);
        expect((await checkRateLimit(bearer(2), config, '/api/verified')).success).toBe(false);
    });

    test('people signing in behind one address each ask about their own attempt', async () => {
        const attempt = (n: number) => ({ maxRequests: 2, windowMs: 60000, credential: `attempt-${n}-secret` });
        for (let person = 0; person < 5; person++) {
            expect(await drain(() => req(), attempt(person), '/api/attempt', 3)).toEqual([true, true, false]);
        }
        // Made-up attempts stay inside the address: ten questions are spent above.
        let accepted = 0;
        for (let n = 100; n < 160; n++) if ((await checkRateLimit(req(), attempt(n), '/api/attempt')).success) accepted++;
        expect(accepted).toBe(2 * SESSION_INGRESS_MULTIPLIER - 10);
        expect((await checkRateLimit(req({}, '203.0.113.9'), attempt(1000), '/api/attempt')).success).toBe(true);
    });

    test('an attempt that carries no secret is counted per address', async () => {
        const config = { maxRequests: 2, windowMs: 60000, credential: undefined };
        expect(await drain(() => req(), config, '/api/no-attempt', 3)).toEqual([true, true, false]);
    });

    test('catalogue reads allow a busy shared address', async () => {
        expect(RateLimitConfigs.publicRead).toEqual({ maxRequests: 300, windowMs: 60000, inMemory: true });
        const results = await drain(() => req(), RateLimitConfigs.publicRead, '/api/branches/map', 300);
        expect(results.every(Boolean)).toBe(true);
        expect((await checkRateLimit(req(), RateLimitConfigs.publicRead, '/api/branches/map')).success).toBe(false);
    });
});
