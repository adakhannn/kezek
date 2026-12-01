import crypto from 'crypto';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { logWarn } from '@/lib/log';
import type { TelegramAuthData } from '@/lib/telegram/verify';

const BOT_TOKEN = '123456:synthetic-bot-token';

/** verify.ts reads TELEGRAM_BOT_TOKEN at import time. */
function loadVerify(): typeof import('@/lib/telegram/verify') {
    const saved = process.env.TELEGRAM_BOT_TOKEN;
    process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
    try {
        let module: typeof import('@/lib/telegram/verify') | undefined;
        jest.isolateModules(() => { module = require('@/lib/telegram/verify'); });
        return module!;
    } finally {
        if (saved === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = saved;
    }
}

function signed(data: Omit<TelegramAuthData, 'hash'>): TelegramAuthData {
    const checkString = Object.entries(data).map(([key, value]) => `${key}=${String(value)}`).sort().join('\n');
    const secret = crypto.createHash('sha256').update(BOT_TOKEN).digest();
    return { ...data, hash: crypto.createHmac('sha256', secret).update(checkString).digest('hex') };
}

describe('verifyTelegramAuth logging (ARCH-04)', () => {
    beforeEach(() => jest.clearAllMocks());

    test('a forged hash is rejected and the warning carries neither the expected nor the received hash', () => {
        const { verifyTelegramAuth } = loadVerify();
        const valid = signed({ id: 42, first_name: 'Test', auth_date: Math.floor(Date.now() / 1000) });
        const forged = { ...valid, hash: 'f'.repeat(64) };

        expect(verifyTelegramAuth(forged)).toBe(false);

        expect(logWarn).toHaveBeenCalledTimes(1);
        expect(logWarn).toHaveBeenCalledWith('Telegram', 'Invalid hash');
        const logged = JSON.stringify((logWarn as jest.Mock).mock.calls);
        expect(logged).not.toMatch(/[0-9a-f]{64}/i);
        expect(logged).not.toContain(valid.hash);
    });

    test('a correctly signed payload is accepted without a warning', () => {
        const { verifyTelegramAuth } = loadVerify();
        expect(verifyTelegramAuth(signed({ id: 42, first_name: 'Test', auth_date: Math.floor(Date.now() / 1000) }))).toBe(true);
        expect(logWarn).not.toHaveBeenCalled();
    });
});

describe('verifyTelegramAuth freshness (security package 3B)', () => {
    const now = () => Math.floor(Date.now() / 1000);

    test('accepts a payload signed 10 minutes ago', () => {
        const { checkTelegramAuth } = loadVerify();
        expect(checkTelegramAuth(signed({ id: 42, auth_date: now() - 600 }))).toEqual({ ok: true });
    });

    test('rejects a payload older than 10 minutes plus the clock skew', () => {
        const { checkTelegramAuth } = loadVerify();
        expect(checkTelegramAuth(signed({ id: 42, auth_date: now() - 600 - 61 }))).toEqual({ ok: false, code: 'auth_expired' });
        expect(checkTelegramAuth(signed({ id: 42, auth_date: now() - 86000 }))).toEqual({ ok: false, code: 'auth_expired' });
    });

    test('rejects a payload dated in the future beyond the clock skew', () => {
        const { checkTelegramAuth } = loadVerify();
        expect(checkTelegramAuth(signed({ id: 42, auth_date: now() + 30 }))).toEqual({ ok: true });
        expect(checkTelegramAuth(signed({ id: 42, auth_date: now() + 120 }))).toEqual({ ok: false, code: 'auth_expired' });
    });

    test('rejects a malformed hash before comparing', () => {
        const { checkTelegramAuth } = loadVerify();
        const valid = signed({ id: 42, auth_date: now() });
        expect(checkTelegramAuth({ ...valid, hash: valid.hash.slice(0, 63) })).toEqual({ ok: false, code: 'invalid_signature' });
        expect(checkTelegramAuth({ ...valid, hash: 'zz' + valid.hash.slice(2) })).toEqual({ ok: false, code: 'invalid_signature' });
        expect(checkTelegramAuth({ ...valid, hash: valid.hash.toUpperCase() })).toEqual({ ok: true });
    });

    test('a missing bot token is not_configured', () => {
        const saved = process.env.TELEGRAM_BOT_TOKEN;
        delete process.env.TELEGRAM_BOT_TOKEN;
        try {
            let module: typeof import('@/lib/telegram/verify') | undefined;
            jest.isolateModules(() => { module = require('@/lib/telegram/verify'); });
            expect(module!.checkTelegramAuth(signed({ id: 42, auth_date: now() }))).toEqual({ ok: false, code: 'not_configured' });
        } finally {
            if (saved !== undefined) process.env.TELEGRAM_BOT_TOKEN = saved;
        }
    });
});

describe('verifyTelegramAuthOnce replay protection (security package 3B)', () => {
    test('one signed payload is accepted once per purpose', async () => {
        const { verifyTelegramAuthOnce } = loadVerify();
        const payload = signed({ id: 42, auth_date: Math.floor(Date.now() / 1000) });

        await expect(verifyTelegramAuthOnce('login', payload)).resolves.toEqual({ ok: true });
        await expect(verifyTelegramAuthOnce('login', payload)).resolves.toEqual({ ok: false, code: 'auth_replayed' });
        await expect(verifyTelegramAuthOnce('login', { ...payload, hash: payload.hash.toUpperCase() }))
            .resolves.toEqual({ ok: false, code: 'auth_replayed' });
        // Linking is a separate purpose; its own replay is rejected too.
        await expect(verifyTelegramAuthOnce('link', payload)).resolves.toEqual({ ok: true });
        await expect(verifyTelegramAuthOnce('link', payload)).resolves.toEqual({ ok: false, code: 'auth_replayed' });
    });

    test('a rejected payload does not claim its hash', async () => {
        const { verifyTelegramAuthOnce } = loadVerify();
        const forged = { ...signed({ id: 42, auth_date: Math.floor(Date.now() / 1000) }), first_name: 'Changed' };
        await expect(verifyTelegramAuthOnce('login', forged)).resolves.toEqual({ ok: false, code: 'invalid_signature' });
    });

    test('an unavailable shared store denies (fail closed)', async () => {
        let module: typeof import('@/lib/telegram/verify') | undefined;
        const saved = process.env.TELEGRAM_BOT_TOKEN;
        process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
        try {
            jest.isolateModules(() => {
                jest.doMock('@/lib/rateLimitShared', () => ({
                    consumeSharedBudgets: jest.fn(async () => [{ success: false, unavailable: true, limit: 1, remaining: 0, reset: 0 }]),
                }));
                module = require('@/lib/telegram/verify');
            });
        } finally {
            if (saved === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = saved;
            jest.dontMock('@/lib/rateLimitShared');
        }
        const payload = signed({ id: 42, auth_date: Math.floor(Date.now() / 1000) });
        await expect(module!.verifyTelegramAuthOnce('login', payload)).resolves.toEqual({ ok: false, code: 'unavailable' });
    });
});

describe('telegramAuthFailure', () => {
    test('maps each code to a stable status, error and code', () => {
        const { telegramAuthFailure } = require('@/lib/telegram/verifyFailure') as typeof import('@/lib/telegram/verifyFailure');
        expect(telegramAuthFailure('auth_expired', 'x')).toMatchObject({ status: 401, error: 'auth', details: { code: 'auth_expired' } });
        expect(telegramAuthFailure('auth_replayed', 'x')).toMatchObject({ status: 409, error: 'conflict', details: { code: 'auth_replayed' } });
        expect(telegramAuthFailure('unavailable', 'x')).toMatchObject({ status: 503, message: 'x', details: { code: 'unavailable' } });
        expect(telegramAuthFailure('invalid_signature', 'x')).toMatchObject({ status: 400, message: 'Неверная подпись данных Telegram' });
    });
});
