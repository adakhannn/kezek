import { peekSharedCounter } from '@/lib/rateLimitShared';
import {
    __resetNonceProbeProtectionForTests,
    isNonceProbeBlocked,
    registerInvalidNonceProbe,
} from '@/lib/telegramMobileNonceProbeProtection';

jest.mock('@/lib/rateLimitShared', () => {
    const real = jest.requireActual('@/lib/rateLimitShared');
    return { ...real, peekSharedCounter: jest.fn(real.peekSharedCounter) };
});
const peek = jest.mocked(peekSharedCounter);

describe('telegramMobileNonceProbeProtection (shared counter, audit A17)', () => {
    beforeEach(() => {
        __resetNonceProbeProtectionForTests();
    });

    test('does not block before threshold', async () => {
        const identifier = 'ip:127.0.0.1';
        for (let i = 0; i < 9; i += 1) {
            await registerInvalidNonceProbe(identifier);
        }

        const result = await isNonceProbeBlocked(identifier);
        expect(result.blocked).toBe(false);
    });

    test('blocks after threshold of invalid nonce probes', async () => {
        const identifier = 'ip:127.0.0.1';
        for (let i = 0; i < 10; i += 1) {
            await registerInvalidNonceProbe(identifier);
        }

        const result = await isNonceProbeBlocked(identifier);
        expect(result.blocked).toBe(true);
        expect(result.retryAfterSec).toBeGreaterThan(0);
    });

    test('an app that waits for its sign-in asks the shared counter once a minute, and a blocked address not at all', async () => {
        peek.mockClear();
        jest.useFakeTimers().setSystemTime(1_000_000);
        try {
            for (let second = 0; second < 60; second += 1) {
                expect((await isNonceProbeBlocked('ip:waiting')).blocked).toBe(false);
                jest.advanceTimersByTime(1000);
            }
            expect(peek).toHaveBeenCalledTimes(1);
            expect((await isNonceProbeBlocked('ip:waiting')).blocked).toBe(false);
            expect(peek).toHaveBeenCalledTimes(2);

            // An unknown nonce drops the remembered answer, so the tenth one is noticed at once.
            for (let i = 0; i < 10; i += 1) {
                expect((await isNonceProbeBlocked('ip:probing')).blocked).toBe(false);
                await registerInvalidNonceProbe('ip:probing');
            }
            const until = await isNonceProbeBlocked('ip:probing');
            expect(until).toEqual({ blocked: true, retryAfterSec: 900 });
            const asked = peek.mock.calls.length;
            jest.advanceTimersByTime(899_000);
            expect(await isNonceProbeBlocked('ip:probing')).toEqual({ blocked: true, retryAfterSec: 1 });
            expect(peek).toHaveBeenCalledTimes(asked);
            jest.advanceTimersByTime(1000);
            expect((await isNonceProbeBlocked('ip:probing')).blocked).toBe(false);
        } finally {
            jest.useRealTimers();
        }
    });
});
