import { serverAuthEn } from '@/app/_components/i18n/dictionaries/serverAuth.en';
import { serverAuthKy } from '@/app/_components/i18n/dictionaries/serverAuth.ky';
import { serverAuthRu } from '@/app/_components/i18n/dictionaries/serverAuth.ru';
import { logError } from '@/lib/log';
import { __resetSharedCountersForTests } from '@/lib/rateLimitShared';
import {
    checkWhatsAppOtpPhoneBlocked,
    normalizeWhatsAppOtpPhone,
    recordWhatsAppOtpWrongCode,
    reserveWhatsAppOtpSend,
    WHATSAPP_OTP_ALLOWED_COUNTRY_CODES,
    WHATSAPP_OTP_DAILY_WARNING,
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
        // All but 3 sends remain for everybody else.
        for (let i = 0; i < WHATSAPP_OTP_LIMITS.globalDaily.maxRequests - 3; i += 1) {
            expect(await reserveWhatsAppOtpSend({ phone: phone(1000 + i) })).toBeNull();
        }
        expect(await reserveWhatsAppOtpSend({ phone: phone(5000) })).toMatchObject({ reason: 'global_daily_cap' });
    });

    test('50 sends per day across Kelchi: Sentry hears of it at 40, and once more when sending stops', async () => {
        // The window of the test before this one is over.
        jest.useFakeTimers({ now: Date.now() + 2 * 24 * 60 * MINUTE });
        const errors = () => (logError as jest.Mock).mock.calls.map(([, message, extra]) => [message, extra]);
        const send = (i: number) => reserveWhatsAppOtpSend({ phone: phone(10_000 + i), address: `198.51.100.${i}` });
        for (let i = 1; i < 40; i += 1) expect(await send(i)).toBeNull();
        expect(errors()).toEqual([]);
        for (let i = 40; i <= 50; i += 1) expect(await send(i)).toBeNull();
        expect(errors()).toEqual([['Most of the daily WhatsApp codes are used; sending stops at the limit', { used: 40, limit: 50 }]]);
        const denial = await send(51);
        expect(denial).toMatchObject({ reason: 'global_daily_cap' });
        expect(errors()[1]).toEqual(['Daily WhatsApp OTP cap reached; sending stopped', { limit: 50 }]);
        expect(whatsAppOtpDenialFields(denial!)).toMatchObject({ status: 429, message: serverAuthRu['server.auth.otpDailyCapReached'] });
        // Somebody goes on asking: refused, and not a word more to Sentry until the next window.
        for (let i = 60; i < 90; i += 1) expect(await send(i)).toMatchObject({ reason: 'global_daily_cap' });
        expect(errors()).toHaveLength(2);
        jest.setSystemTime(Date.now() + 24 * 60 * MINUTE + 1000);
        for (let i = 1; i <= 50; i += 1) expect(await send(i)).toBeNull();
        expect(await send(51)).toMatchObject({ reason: 'global_daily_cap' });
        expect(errors()).toHaveLength(4);
    });

    test('one address gets 20 sends a day: the codes of the others are not its to use up', async () => {
        const mine = '203.0.113.7';
        const { addressDaily, globalDaily } = WHATSAPP_OTP_LIMITS;
        expect(addressDaily.maxRequests).toBe(20);
        for (let i = 0; i < 20; i += 1) expect(await reserveWhatsAppOtpSend({ phone: phone(30_000 + i), address: mine })).toBeNull();
        const denial = await reserveWhatsAppOtpSend({ phone: phone(31_000), address: mine });
        expect(denial).toMatchObject({ reason: 'address_daily_limit' });
        expect(whatsAppOtpDenialFields(denial!)).toMatchObject({
            status: 429, error: 'rate_limit', message: serverAuthRu['server.auth.otpAddressDailyLimit'], details: { code: 'address_daily_limit' },
        });
        // Asking on spends nothing: everybody else has the other 30.
        for (let i = 0; i < 30; i += 1) await reserveWhatsAppOtpSend({ phone: phone(32_000 + i), address: mine });
        for (let i = 0; i < globalDaily.maxRequests - 20; i += 1) {
            expect(await reserveWhatsAppOtpSend({ phone: phone(33_000 + i), address: `198.51.100.${i}` })).toBeNull();
        }
        expect(await reserveWhatsAppOtpSend({ phone: phone(34_000), address: '192.0.2.1' })).toMatchObject({ reason: 'global_daily_cap' });
    });

    test('there are codes left when Sentry is told, and more than one address of them', () => {
        const { addressDaily, globalDaily } = WHATSAPP_OTP_LIMITS;
        expect(WHATSAPP_OTP_DAILY_WARNING).toBeLessThan(globalDaily.maxRequests);
        expect(addressDaily.maxRequests * 2).toBeLessThan(globalDaily.maxRequests);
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

    test('the codes of a sign-in and of a profile are counted together for an address', async () => {
        const address = '203.0.113.9';
        for (let i = 0; i < 10; i += 1) expect(await reserveWhatsAppOtpSend({ phone: phone(40_000 + i), address })).toBeNull();
        for (let i = 0; i < 10; i += 1) expect(await reserveProfileOtpSend({ phone: phone(41_000 + i), userId: `user-${i}`, address })).toBeNull();
        expect(await reserveProfileOtpSend({ phone: phone(42_000), userId: 'user-99', address })).toMatchObject({
            ok: false, status: 429, error: 'rate_limit', details: { code: 'address_daily_limit' },
        });
    });

    test('app builds older than the limit of an address show its sentence as it is: it must not read like a lost connection', () => {
        // Their rule for «Нет подключения к интернету» (apps/mobile/src/lib/errors.ts, isNetworkError).
        const lostConnection = /network|failed to fetch|internet|соединени|сети/i;
        for (const words of [serverAuthRu, serverAuthKy, serverAuthEn]) expect(words['server.auth.otpAddressDailyLimit']).not.toMatch(lostConnection);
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
