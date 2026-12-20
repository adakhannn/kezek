import {
    __resetNonceProbeProtectionForTests,
    isNonceProbeBlocked,
    registerInvalidNonceProbe,
} from '@/lib/telegramMobileNonceProbeProtection';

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
});
