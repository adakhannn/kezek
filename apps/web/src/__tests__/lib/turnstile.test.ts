import {
    getTurnstileAllowedHostnames,
    isTurnstileEnabled,
    TURNSTILE_SITEVERIFY_URL,
    turnstileIdempotencyKey,
    verifyTurnstileToken,
    type VerifyTurnstileOptions,
} from '@/lib/turnstile';

const REAL_SECRET = '0x4AAAAAAA-synthetic-secret';
const PASS_SECRET = '1x0000000000000000000000000000000AA';
const FAIL_SECRET = '2x0000000000000000000000000000000AA';

function answer(body: unknown, status = 200) {
    return jest.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
}

function options(fetchImpl: jest.Mock, overrides: Partial<VerifyTurnstileOptions> = {}): VerifyTurnstileOptions {
    return {
        token: 'widget-token',
        secret: REAL_SECRET,
        expectedAction: 'guest_booking',
        allowedHostnames: ['kezek.vercel.app', 'localhost'],
        fetchImpl: fetchImpl as unknown as typeof fetch,
        ...overrides,
    };
}

describe('verifyTurnstileToken', () => {
    test('passes a successful answer for an allowed host and the expected action', async () => {
        const fetchImpl = answer({ success: true, hostname: 'kezek.vercel.app', action: 'guest_booking' });
        await expect(verifyTurnstileToken(options(fetchImpl, { remoteIp: '203.0.113.7', idempotencyKey: 'key-1' })))
            .resolves.toEqual({ outcome: 'pass' });
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe(TURNSTILE_SITEVERIFY_URL);
        expect(init.method).toBe('POST');
        const body = init.body as URLSearchParams;
        expect(body.get('secret')).toBe(REAL_SECRET);
        expect(body.get('response')).toBe('widget-token');
        expect(body.get('remoteip')).toBe('203.0.113.7');
        expect(body.get('idempotency_key')).toBe('key-1');
        expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    test('does not send a remoteip that is not an IP address', async () => {
        const fetchImpl = answer({ success: true, hostname: 'localhost', action: 'guest_booking' });
        await verifyTurnstileToken(options(fetchImpl, { remoteIp: 'development-local' }));
        const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect((init.body as URLSearchParams).has('remoteip')).toBe(false);
    });

    test.each([
        ['invalid-input-response'],
        ['timeout-or-duplicate'],
        ['missing-input-response'],
    ])('fails on the visitor token error %s', async (code) => {
        const fetchImpl = answer({ success: false, 'error-codes': [code] });
        await expect(verifyTurnstileToken(options(fetchImpl))).resolves.toEqual({ outcome: 'fail', reason: code });
    });

    test('fails on a refusal without error codes', async () => {
        await expect(verifyTurnstileToken(options(answer({ success: false }))))
            .resolves.toEqual({ outcome: 'fail', reason: 'rejected' });
    });

    test.each([
        ['invalid-input-secret'],
        ['missing-input-secret'],
        ['bad-request'],
        ['internal-error'],
    ])('treats the server-side error %s as unavailable (fail open), not as the visitor failing', async (code) => {
        const fetchImpl = answer({ success: false, 'error-codes': [code] });
        await expect(verifyTurnstileToken(options(fetchImpl))).resolves.toEqual({ outcome: 'unavailable', reason: code });
    });

    test('fails a token issued for another hostname', async () => {
        const fetchImpl = answer({ success: true, hostname: 'evil.example', action: 'guest_booking' });
        await expect(verifyTurnstileToken(options(fetchImpl))).resolves.toEqual({ outcome: 'fail', reason: 'hostname-mismatch' });
    });

    test('fails a token issued for another action', async () => {
        const fetchImpl = answer({ success: true, hostname: 'kezek.vercel.app', action: 'login' });
        await expect(verifyTurnstileToken(options(fetchImpl))).resolves.toEqual({ outcome: 'fail', reason: 'action-mismatch' });
    });

    test('a timeout is unavailable (fail open)', async () => {
        const fetchImpl = jest.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }));
        await expect(verifyTurnstileToken(options(fetchImpl as unknown as jest.Mock, { timeoutMs: 20 })))
            .resolves.toEqual({ outcome: 'unavailable', reason: 'timeout' });
    });

    test('a network failure, a 5xx and a malformed body are unavailable (fail open)', async () => {
        const network = jest.fn(async () => { throw new TypeError('fetch failed'); });
        await expect(verifyTurnstileToken(options(network))).resolves.toEqual({ outcome: 'unavailable', reason: 'network' });
        await expect(verifyTurnstileToken(options(answer({}, 502)))).resolves.toEqual({ outcome: 'unavailable', reason: 'http-502' });
        const malformed = jest.fn(async () => new Response('not json', { status: 200 }));
        await expect(verifyTurnstileToken(options(malformed))).resolves.toEqual({ outcome: 'unavailable', reason: 'malformed-answer' });
    });

    test('an empty or oversized token fails without a network call', async () => {
        const fetchImpl = answer({ success: true });
        await expect(verifyTurnstileToken(options(fetchImpl, { token: '' }))).resolves.toMatchObject({ outcome: 'fail' });
        await expect(verifyTurnstileToken(options(fetchImpl, { token: 'x'.repeat(2049) }))).resolves.toMatchObject({ outcome: 'fail' });
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    test("Cloudflare's test secrets: the pass key passes without host/action, the fail key fails", async () => {
        const dummyPass = answer({ success: true, hostname: 'example.com', action: '' });
        await expect(verifyTurnstileToken(options(dummyPass, { secret: PASS_SECRET }))).resolves.toEqual({ outcome: 'pass' });
        const dummyFail = answer({ success: false, 'error-codes': ['invalid-input-response'] });
        await expect(verifyTurnstileToken(options(dummyFail, { secret: FAIL_SECRET })))
            .resolves.toEqual({ outcome: 'fail', reason: 'invalid-input-response' });
    });
});

describe('turnstile configuration', () => {
    const original = process.env.TURNSTILE_SECRET_KEY;
    afterEach(() => {
        if (original === undefined) delete process.env.TURNSTILE_SECRET_KEY;
        else process.env.TURNSTILE_SECRET_KEY = original;
    });

    test('the captcha is ON only with a non-empty secret', () => {
        delete process.env.TURNSTILE_SECRET_KEY;
        expect(isTurnstileEnabled()).toBe(false);
        process.env.TURNSTILE_SECRET_KEY = '   ';
        expect(isTurnstileEnabled()).toBe(false);
        process.env.TURNSTILE_SECRET_KEY = PASS_SECRET;
        expect(isTurnstileEnabled()).toBe(true);
    });

    test('allowed hostnames are the public site and the request host, without ports', () => {
        const req = new Request('http://localhost:3000/api/quick-book-guest', {
            method: 'POST',
            headers: { host: 'localhost:3000', 'x-forwarded-host': 'preview-kezek.vercel.app' },
        });
        expect(getTurnstileAllowedHostnames(req)).toEqual(expect.arrayContaining(['kezek.vercel.app', 'preview-kezek.vercel.app', 'localhost']));
    });

    test('the Cloudflare idempotency key is a stable UUID per request id and token', () => {
        const key = turnstileIdempotencyKey('55555555-5555-4555-8555-555555555555', 'token-a');
        expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
        expect(turnstileIdempotencyKey('55555555-5555-4555-8555-555555555555', 'token-a')).toBe(key);
        expect(turnstileIdempotencyKey('55555555-5555-4555-8555-555555555555', 'token-b')).not.toBe(key);
    });
});
