import { serverBusinessRu } from '@/app/_components/i18n/dictionaries/serverBusiness.ru';
import {
    APPLICATION_BODY_MAX_BYTES,
    APPLICATION_SUBMISSION_LIMITS,
    applicationSubmissionLimitResponse,
    readApplicationBody,
} from '@/lib/applicationSubmissionLimits';
import { __resetSharedCountersForTests } from '@/lib/rateLimitShared';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const HOUR = 60 * 60_000;
const request = (address = '203.0.113.7', init: RequestInit = {}) =>
    new Request('http://localhost/api/business-role-applications', { method: 'POST', ...init, headers: { 'x-real-ip': address, ...(init.headers ?? {}) } });

async function submit(kind: 'business' | 'role', userId: string, address?: string) {
    return applicationSubmissionLimitResponse(request(address), kind, userId);
}

describe('application submission limits (shared limiter, in-process outside production)', () => {
    const original = process.env;
    beforeEach(() => {
        __resetSharedCountersForTests();
        process.env = { ...original, RATE_LIMIT_TRUSTED_IP_HEADER: 'x-real-ip' };
        jest.useRealTimers();
    });
    afterEach(() => { process.env = original; jest.useRealTimers(); });

    test('the documented numbers', () => {
        expect(APPLICATION_SUBMISSION_LIMITS).toEqual({
            business: { hourly: { maxRequests: 3, windowMs: HOUR }, daily: { maxRequests: 5, windowMs: 24 * HOUR } },
            role: { hourly: { maxRequests: 10, windowMs: HOUR }, daily: { maxRequests: 20, windowMs: 24 * HOUR } },
            address: { hourly: { maxRequests: 30, windowMs: HOUR }, daily: { maxRequests: 100, windowMs: 24 * HOUR } },
        });
    });

    test('a business applicant gets 3 per hour, then a 429 with the wait in minutes; 5 per day', async () => {
        jest.useFakeTimers({ now: new Date('2026-12-02T06:00:00Z') });
        for (let i = 0; i < 3; i += 1) expect(await submit('business', 'user-1')).toBeNull();
        const denied = await submit('business', 'user-1');
        expect(denied?.status).toBe(429);
        expect(Number(denied?.headers.get('Retry-After'))).toBeGreaterThan(0);
        const body = await denied!.json();
        expect(body).toMatchObject({ ok: false, code: 'rate_limited', error: 'rate_limit_exceeded' });
        expect(body.message).toBe(serverBusinessRu['server.business.applicationRateLimited'].replace('{minutes}', '60'));
        // Other accounts and the role kind of the same account have their own counters.
        expect(await submit('business', 'user-2')).toBeNull();
        expect(await submit('role', 'user-1')).toBeNull();
        // The next hour allows 2 more (5 a day), then the account waits for the day window.
        jest.setSystemTime(Date.now() + HOUR + 1000);
        expect(await submit('business', 'user-1')).toBeNull();
        expect(await submit('business', 'user-1')).toBeNull();
        const daily = await submit('business', 'user-1');
        expect(daily?.status).toBe(429);
        expect((await daily!.json()).retryAfter).toBeGreaterThan(HOUR / 1000);
    });

    test('a role applicant gets 10 per hour', async () => {
        for (let i = 0; i < 10; i += 1) expect(await submit('role', 'user-1')).toBeNull();
        expect((await submit('role', 'user-1'))?.status).toBe(429);
    });

    test('one address gets 30 per hour across accounts and kinds; another address is not affected', async () => {
        for (let i = 0; i < 30; i += 1) expect(await submit(i % 2 ? 'role' : 'business', `user-${i}`)).toBeNull();
        expect((await submit('role', 'fresh-user'))?.status).toBe(429);
        expect(await submit('role', 'fresh-user', '198.51.100.9')).toBeNull();
    });

    test('an exhausted account does not spend the allowance of its address', async () => {
        for (let i = 0; i < 3; i += 1) expect(await submit('business', 'spammer')).toBeNull();
        for (let i = 0; i < 50; i += 1) expect((await submit('business', 'spammer'))?.status).toBe(429);
        for (let i = 0; i < 27; i += 1) expect(await submit('role', `neighbour-${i}`)).toBeNull();
    });

    test('production without a trusted client address denies with 503 (fail closed)', async () => {
        process.env = { ...original, NODE_ENV: 'production', RATE_LIMIT_TRUSTED_IP_HEADER: '' };
        const denied = await submit('role', 'user-1');
        expect(denied?.status).toBe(503);
        expect(await denied!.json()).toMatchObject({ ok: false, code: 'service_unavailable' });
    });
});

describe('application request body', () => {
    const invalid = () => Response.json({ ok: false, message: 'invalid' }, { status: 400 });
    const post = (body: string, headers: Record<string, string> = {}) =>
        new Request('http://localhost/api/business-applications', { method: 'POST', body, headers });

    test('a JSON object is accepted', async () => {
        expect(await readApplicationBody(post(JSON.stringify({ message: 'Привет' })), invalid)).toEqual({ ok: true, input: { message: 'Привет' } });
    });

    test.each(['not json', '[1,2]', 'null', '"text"'])('%s is the route\'s 400', async (body) => {
        const result = await readApplicationBody(post(body), invalid);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.response.status).toBe(400);
    });

    test('a body over the limit is 413, by declared length or by bytes read', async () => {
        const big = JSON.stringify({ message: 'ж'.repeat(APPLICATION_BODY_MAX_BYTES / 2) });
        for (const request of [post('{}', { 'content-length': String(APPLICATION_BODY_MAX_BYTES + 1) }), post(big)]) {
            const result = await readApplicationBody(request, invalid);
            expect(result.ok).toBe(false);
            if (!result.ok) {
                expect(result.response.status).toBe(413);
                expect(await result.response.json()).toEqual({ ok: false, code: 'payload_too_large', message: serverBusinessRu['server.business.applicationTooLarge'] });
            }
        }
    });
});
