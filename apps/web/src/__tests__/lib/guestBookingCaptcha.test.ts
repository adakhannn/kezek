import { createHash } from 'node:crypto';

jest.mock('@/lib/log', () => ({ logDebug: jest.fn(), logWarn: jest.fn(), logError: jest.fn() }));

import { checkGuestBookingCaptcha, GUEST_BOOKING_CAPTCHA_ACTION } from '@/lib/guestBookingCaptcha';
import { logWarn } from '@/lib/log';

const requestId = '55555555-5555-4555-8555-555555555555';
const guestSecret = 'a'.repeat(64);
const identity = { requestId, guestSecret };
const secret = '0x4AAAAAAA-synthetic-secret';
const callerHash = createHash('sha256').update(`guest:${guestSecret}`).digest('hex');

const request = (token?: string) => new Request('http://localhost/api/quick-book-guest', {
    method: 'POST',
    headers: token ? { 'X-Turnstile-Token': token } : {},
});

async function errorCode(response: Response | null) {
    expect(response).not.toBeNull();
    expect(response!.status).toBe(400);
    return ((await response!.json()) as { error: string }).error;
}

beforeEach(() => jest.clearAllMocks());

test('OFF (no secret): nothing is read or verified', async () => {
    const readReceipt = jest.fn();
    const verify = jest.fn();
    await expect(checkGuestBookingCaptcha(request(), identity, { secret: null, readReceipt, verify })).resolves.toBeNull();
    expect(readReceipt).not.toHaveBeenCalled();
    expect(verify).not.toHaveBeenCalled();
});

test('ON: a new request without a token is captcha_required', async () => {
    const verify = jest.fn();
    const response = await checkGuestBookingCaptcha(request(), identity, { secret, readReceipt: async () => null, verify });
    expect(await errorCode(response)).toBe('captcha_required');
    expect(verify).not.toHaveBeenCalled();
});

test('ON: a verified token passes with the guest_booking action and a per-token idempotency key', async () => {
    const verify = jest.fn(async () => ({ outcome: 'pass' as const }));
    await expect(checkGuestBookingCaptcha(request('tok'), identity, { secret, readReceipt: async () => null, verify })).resolves.toBeNull();
    expect(verify).toHaveBeenCalledWith(expect.objectContaining({
        token: 'tok', secret, expectedAction: GUEST_BOOKING_CAPTCHA_ACTION, idempotencyKey: expect.any(String),
        allowedHostnames: expect.arrayContaining(['localhost']),
    }));
});

test('ON: a rejected token is captcha_failed', async () => {
    const verify = jest.fn(async () => ({ outcome: 'fail' as const, reason: 'timeout-or-duplicate' }));
    const response = await checkGuestBookingCaptcha(request('spent'), identity, { secret, readReceipt: async () => null, verify });
    expect(await errorCode(response)).toBe('captcha_failed');
});

test('ON: Cloudflare unavailable fails open with a warning', async () => {
    const verify = jest.fn(async () => ({ outcome: 'unavailable' as const, reason: 'timeout' }));
    await expect(checkGuestBookingCaptcha(request('tok'), identity, { secret, readReceipt: async () => null, verify })).resolves.toBeNull();
    expect(logWarn).toHaveBeenCalledWith('GuestBookingCaptcha', expect.stringContaining('fail-open'), { reason: 'timeout' });
});

test('ON: a retry of a request id this guest already got an answer for needs no token and no verification', async () => {
    const readReceipt = jest.fn(async () => ({ caller_hash: callerHash, response: { booking_id: 'b-1', confirmed: true } }));
    const verify = jest.fn();
    await expect(checkGuestBookingCaptcha(request(), identity, { secret, readReceipt, verify })).resolves.toBeNull();
    await expect(checkGuestBookingCaptcha(request('spent-token'), identity, { secret, readReceipt, verify })).resolves.toBeNull();
    expect(readReceipt).toHaveBeenCalledWith(requestId);
    expect(verify).not.toHaveBeenCalled();
});

test("ON: another caller's receipt, an unanswered receipt or a failed lookup do not skip the captcha", async () => {
    const verify = jest.fn();
    for (const readReceipt of [
        async () => ({ caller_hash: 'f'.repeat(64), response: { booking_id: 'b-1', confirmed: true } }),
        async () => ({ caller_hash: callerHash, response: null }),
        async () => { throw new Error('db down'); },
    ]) {
        expect(await errorCode(await checkGuestBookingCaptcha(request(), identity, { secret, readReceipt, verify }))).toBe('captcha_required');
    }
    expect(verify).not.toHaveBeenCalled();
});
