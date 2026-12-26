import { serverAuthRu } from '@/app/_components/i18n/dictionaries/serverAuth.ru';
import { logError } from '@/lib/log';
import { __resetSharedCountersForTests } from '@/lib/rateLimitShared';
import {
    checkWhatsAppOtpPhoneBlocked,
    normalizeWhatsAppOtpPhone,
    recordWhatsAppOtpWrongCode,
    reserveWhatsAppOtpSend,
    WHATSAPP_OTP_ALLOWED_COUNTRY_CODES,
    WHATSAPP_OTP_LIMITS,
    whatsAppOtpDenialFields,
} from '@/lib/whatsAppOtpLimits';
import { reserveProfileOtpSend } from '@/lib/whatsAppSendOtpRouteService';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const phone = (n: number) => `+996555${String(n).padStart(6, '0')}`;
const MINUTE = 60_000;

describe('WhatsApp OTP limits (shared limiter, in-process outside production)', () => {
    beforeEach(() => {
        __resetSharedCountersForTests();
        jest.clearAllMocks();
        jest.useRealTimers();
    });

    test('only Kyrgyz numbers with 9 national digits may receive codes', () => {
        expect(WHATSAPP_OTP_ALLOWED_COUNTRY_CODES).toEqual(['996']);
        expect(normalizeWhatsAppOtpPhone('+996 555 12-34-56')).toEqual({ ok: true, phone: '+996555123456' });
        expect(normalizeWhatsAppOtpPhone('0555123456')).toEqual({ ok: true, phone: '+996555123456' });
        expect(normalizeWhatsAppOtpPhone('+99655512345')).toEqual({ ok: false, reason: 'invalid' });
        expect(normalizeWhatsAppOtpPhone('+77011234567')).toEqual({ ok: false, reason: 'country' });
        expect(normalizeWhatsAppOtpPhone('+12025550143')).toEqual({ ok: false, reason: 'country' });
        expect(normalizeWhatsAppOtpPhone('hello')).toEqual({ ok: false, reason: 'invalid' });
    });

    test('3 sends per phone per 15 minutes, then 10 per 24 hours', async () => {
        jest.useFakeTimers({ now: new Date('2026-12-01T06:00:00Z') });
        const target = phone(1);
        for (let i = 0; i < 3; i += 1) expect(await reserveWhatsAppOtpSend({ phone: target })).toBeNull();
        const short = await reserveWhatsAppOtpSend({ phone: target });
        expect(short).toMatchObject({ reason: 'phone_rate_limit' });
        expect(short!.retryAfterSec).toBeGreaterThan(0);
        expect(short!.retryAfterSec).toBeLessThanOrEqual(15 * 60);
        // Another phone is not affected.
        expect(await reserveWhatsAppOtpSend({ phone: phone(2) })).toBeNull();
        // Windows of 15 minutes: 3 + 3 + 3 + 1 = 10 sends, the 11th is refused for the day.
        for (let window = 0; window < 3; window += 1) {
            jest.setSystemTime(Date.now() + 15 * MINUTE + 1000);
            const allowed = window < 2 ? 3 : 1;
            for (let i = 0; i < allowed; i += 1) expect(await reserveWhatsAppOtpSend({ phone: target })).toBeNull();
        }
        expect(await reserveWhatsAppOtpSend({ phone: target })).toMatchObject({ reason: 'phone_daily_limit' });
    });

    test('a refused request spends nothing: the service cap is not charged by a phone over its limit', async () => {
        const target = phone(3);
        for (let i = 0; i < 3; i += 1) await reserveWhatsAppOtpSend({ phone: target });
        for (let i = 0; i < 20; i += 1) expect(await reserveWhatsAppOtpSend({ phone: target })).toMatchObject({ reason: 'phone_rate_limit' });
        // 300 - 3 sends remain for everybody else.
        for (let i = 0; i < 297; i += 1) expect(await reserveWhatsAppOtpSend({ phone: phone(1000 + i) })).toBeNull();
        expect(await reserveWhatsAppOtpSend({ phone: phone(5000) })).toMatchObject({ reason: 'global_daily_cap' });
    });

    test('300 sends per day across Kelchi, then sending stops and Sentry gets an error', async () => {
        for (let i = 0; i < WHATSAPP_OTP_LIMITS.globalDaily.maxRequests; i += 1) {
            expect(await reserveWhatsAppOtpSend({ phone: phone(10_000 + i) })).toBeNull();
        }
        expect(logError).not.toHaveBeenCalled();
        const denial = await reserveWhatsAppOtpSend({ phone: phone(20_000) });
        expect(denial).toMatchObject({ reason: 'global_daily_cap' });
        expect(logError).toHaveBeenCalledWith('WhatsAppOtpLimits', 'Daily WhatsApp OTP cap reached; sending stopped', { limit: 300 });
        expect(whatsAppOtpDenialFields(denial!)).toMatchObject({ status: 429, message: serverAuthRu['server.auth.otpDailyCapReached'] });
    });

    test('15 wrong codes per phone block it for 24 hours: no sends and no checks', async () => {
        jest.useFakeTimers({ now: new Date('2026-12-01T06:00:00Z') });
        const target = phone(4);
        for (let i = 1; i < 15; i += 1) expect(await recordWhatsAppOtpWrongCode(target)).toBeNull();
        expect(await checkWhatsAppOtpPhoneBlocked(target)).toBeNull();
        // Late in the window, the 15th wrong code starts a full 24-hour block.
        jest.setSystemTime(Date.now() + 20 * 60 * MINUTE);
        const block = await recordWhatsAppOtpWrongCode(target);
        expect(block).toMatchObject({ reason: 'phone_blocked' });
        expect(block!.retryAfterSec).toBe(24 * 60 * 60);
        expect(await checkWhatsAppOtpPhoneBlocked(target)).toMatchObject({ reason: 'phone_blocked' });
        expect(await reserveWhatsAppOtpSend({ phone: target })).toMatchObject({ reason: 'phone_blocked' });
        expect(whatsAppOtpDenialFields(block!)).toMatchObject({ status: 429, message: serverAuthRu['server.auth.otpPhoneBlocked'] });
        // Still blocked 23 hours later, free after 24.
        jest.setSystemTime(Date.now() + 23 * 60 * MINUTE);
        expect(await checkWhatsAppOtpPhoneBlocked(target)).toMatchObject({ reason: 'phone_blocked' });
        jest.setSystemTime(Date.now() + 61 * MINUTE);
        expect(await checkWhatsAppOtpPhoneBlocked(target)).toBeNull();
        expect(await reserveWhatsAppOtpSend({ phone: target })).toBeNull();
    });

    test('profile linking: 3 per 15 minutes and 10 per day per account, even across phones', async () => {
        jest.useFakeTimers({ now: new Date('2026-12-01T06:00:00Z') });
        const account = 'user-1';
        for (let i = 0; i < 3; i += 1) expect(await reserveProfileOtpSend({ phone: phone(100 + i), userId: account })).toBeNull();
        expect(await reserveProfileOtpSend({ phone: phone(110), userId: account })).toMatchObject({
            ok: false, status: 429, error: 'rate_limit', details: { code: 'account_rate_limit' },
        });
        expect(await reserveProfileOtpSend({ phone: phone(111), userId: 'user-2' })).toBeNull();
        for (let window = 0; window < 3; window += 1) {
            jest.setSystemTime(Date.now() + 15 * MINUTE + 1000);
            const allowed = window < 2 ? 3 : 1;
            for (let i = 0; i < allowed; i += 1) expect(await reserveProfileOtpSend({ phone: phone(200 + window * 10 + i), userId: account })).toBeNull();
        }
        expect(await reserveProfileOtpSend({ phone: phone(300), userId: account })).toMatchObject({ details: { code: 'account_daily_limit' } });
    });

    test('profile linking refuses other countries before any limit is charged', async () => {
        expect(await reserveProfileOtpSend({ phone: '+77011234567', userId: 'user-3' })).toMatchObject({
            ok: false, status: 400, error: 'validation', details: { code: 'country_not_supported' },
            message: serverAuthRu['server.auth.otpCountryNotSupported'],
        });
    });
});

describe('fail closed in production', () => {
    const env = { ...process.env };
    afterEach(() => { process.env = { ...env }; });

    test('without the shared limiter every send and check is refused', async () => {
        Object.assign(process.env, { NODE_ENV: 'production' });
        delete process.env.UPSTASH_REDIS_REST_URL;
        delete process.env.UPSTASH_REDIS_REST_TOKEN;
        delete process.env.KV_REST_API_URL;
        delete process.env.KV_REST_API_TOKEN;
        const denial = await reserveWhatsAppOtpSend({ phone: phone(9) });
        expect(denial).toEqual({ reason: 'limiter_unavailable', retryAfterSec: 1 });
        expect(whatsAppOtpDenialFields(denial!)).toMatchObject({ status: 503, error: 'service_unavailable' });
        expect(await checkWhatsAppOtpPhoneBlocked(phone(9))).toMatchObject({ reason: 'limiter_unavailable' });
        expect(await recordWhatsAppOtpWrongCode(phone(9))).toMatchObject({ reason: 'limiter_unavailable' });
    });
});
