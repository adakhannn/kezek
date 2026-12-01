/**
 * Limits of WhatsApp one-time codes (security package 1, 1 Dec 2026). Every code costs money at
 * Meta, and the old per-phone limit lived in a process Map that a Vercel instance forgets. These
 * counters live in the shared limiter (lib/rateLimitShared.ts): one count across instances, and a
 * production deployment without Redis denies (fail closed).
 *
 *   * phone: 3 sends per 15 minutes and 10 per 24 hours;
 *   * wrong codes: 15 per phone per 24 hours, then the phone is blocked for 24 hours (no sends, no checks);
 *   * the whole service: 300 sends per 24 hours, then sending stops and Sentry gets an error;
 *   * profile linking (/api/whatsapp/send-otp): 3 per 15 minutes and 10 per 24 hours per account;
 *   * countries: only WHATSAPP_OTP_ALLOWED_COUNTRY_CODES (Kyrgyzstan, +996 and 9 digits).
 *
 * Windows start with the first event and last their full length (fixed windows, not calendar days).
 */
import { normalizePhoneE164 } from '@shared-client/validation';
import type { NextResponse } from 'next/server';

import { serverAuthRu } from '@/app/_components/i18n/dictionaries/serverAuth.ru';
import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { alreadyReportedUnavailableResponse, createErrorResponse } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import {
    consumeSharedBudgets,
    peekSharedCounter,
    recordSharedFailure,
    type SharedBudget,
} from '@/lib/rateLimitShared';

/**
 * Country calling codes that may receive a WhatsApp code. The owner adds a country here (its
 * national length goes to E164_NATIONAL_DIGITS in packages/shared-client when it is fixed).
 */
export const WHATSAPP_OTP_ALLOWED_COUNTRY_CODES: readonly string[] = ['996'];

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const WHATSAPP_OTP_LIMITS = {
    phoneShort: { maxRequests: 3, windowMs: 15 * MINUTE },
    phoneDaily: { maxRequests: 10, windowMs: DAY },
    globalDaily: { maxRequests: 300, windowMs: DAY },
    accountShort: { maxRequests: 3, windowMs: 15 * MINUTE },
    accountDaily: { maxRequests: 10, windowMs: DAY },
    wrongCodesDaily: { maxRequests: 15, windowMs: DAY },
} as const;

export type WhatsAppOtpPhone = { ok: true; phone: string } | { ok: false; reason: 'invalid' | 'country' };

/** The phone in E.164 if it is plausible and its country may receive codes. */
export function normalizeWhatsAppOtpPhone(input: string | null | undefined): WhatsAppOtpPhone {
    const phone = normalizePhoneE164(input);
    if (!phone) return { ok: false, reason: 'invalid' };
    const allowed = WHATSAPP_OTP_ALLOWED_COUNTRY_CODES.some((code) => phone.startsWith(`+${code}`));
    return allowed ? { ok: true, phone } : { ok: false, reason: 'country' };
}

export type WhatsAppOtpDenialReason =
    | 'phone_rate_limit'
    | 'phone_daily_limit'
    | 'global_daily_cap'
    | 'account_rate_limit'
    | 'account_daily_limit'
    | 'phone_blocked'
    | 'limiter_unavailable';

export type WhatsAppOtpDenial = { reason: WhatsAppOtpDenialReason; retryAfterSec: number };

const wrongCodes = (phone: string): SharedBudget => ({ scope: 'whatsapp-otp:wrong-code:phone', identity: phone, ...WHATSAPP_OTP_LIMITS.wrongCodesDaily });
const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));
const UNAVAILABLE: WhatsAppOtpDenial = { reason: 'limiter_unavailable', retryAfterSec: 1 };

/** A phone with 15 wrong codes in its window: blocked until the window ends. */
export async function checkWhatsAppOtpPhoneBlocked(phone: string): Promise<WhatsAppOtpDenial | null> {
    const counter = await peekSharedCounter(wrongCodes(phone));
    if ('unavailable' in counter) return UNAVAILABLE;
    return counter.count >= WHATSAPP_OTP_LIMITS.wrongCodesDaily.maxRequests
        ? { reason: 'phone_blocked', retryAfterSec: seconds(counter.ttlMs) }
        : null;
}

/** Counts one wrong code; returns the block when this one reached the limit. */
export async function recordWhatsAppOtpWrongCode(phone: string): Promise<WhatsAppOtpDenial | null> {
    const counter = await recordSharedFailure(wrongCodes(phone));
    if ('unavailable' in counter) return UNAVAILABLE;
    return counter.count >= WHATSAPP_OTP_LIMITS.wrongCodesDaily.maxRequests
        ? { reason: 'phone_blocked', retryAfterSec: seconds(counter.ttlMs) }
        : null;
}

/**
 * Reserves one send to `phone` (and, for profile linking, by `accountId`): a blocked phone is refused
 * first, then every budget is charged atomically, so a refused request spends nothing. Call it right
 * before the provider call, after every other check.
 */
export async function reserveWhatsAppOtpSend({ phone, accountId }: { phone: string; accountId?: string }): Promise<WhatsAppOtpDenial | null> {
    const blocked = await checkWhatsAppOtpPhoneBlocked(phone);
    if (blocked) return blocked;
    const budgets: Array<[WhatsAppOtpDenialReason, SharedBudget]> = [
        ['phone_rate_limit', { scope: 'whatsapp-otp:send:phone:15m', identity: phone, ...WHATSAPP_OTP_LIMITS.phoneShort }],
        ['phone_daily_limit', { scope: 'whatsapp-otp:send:phone:24h', identity: phone, ...WHATSAPP_OTP_LIMITS.phoneDaily }],
        ...(accountId ? [
            ['account_rate_limit', { scope: 'whatsapp-otp:send:account:15m', identity: accountId, ...WHATSAPP_OTP_LIMITS.accountShort }],
            ['account_daily_limit', { scope: 'whatsapp-otp:send:account:24h', identity: accountId, ...WHATSAPP_OTP_LIMITS.accountDaily }],
        ] as Array<[WhatsAppOtpDenialReason, SharedBudget]> : []),
        // Last: a request refused by its own phone or account must not spend the service allowance.
        ['global_daily_cap', { scope: 'whatsapp-otp:send:global:24h', identity: 'kezek', ...WHATSAPP_OTP_LIMITS.globalDaily }],
    ];
    const results = await consumeSharedBudgets(budgets.map(([, budget]) => budget));
    if (results.some((result) => result.unavailable)) return UNAVAILABLE;
    const failed = results.findIndex((result) => !result.success);
    if (failed < 0) return null;
    const reason = budgets[failed][0];
    if (reason === 'global_daily_cap') {
        // Money: the owner must learn that codes stopped (Sentry issue), not only the visitor.
        logError('WhatsAppOtpLimits', 'Daily WhatsApp OTP cap reached; sending stopped', {
            limit: WHATSAPP_OTP_LIMITS.globalDaily.maxRequests,
        });
    }
    return { reason, retryAfterSec: results[failed].retryAfter ?? 1 };
}

const MESSAGES: Record<WhatsAppOtpDenialReason, (retryAfterSec: number) => string> = {
    phone_rate_limit: (s) => serverAuthRu['server.auth.otpPhoneRateLimited'].replace('{seconds}', String(s)),
    phone_daily_limit: () => serverAuthRu['server.auth.otpPhoneDailyLimit'],
    global_daily_cap: () => serverAuthRu['server.auth.otpDailyCapReached'],
    account_rate_limit: (s) => serverAuthRu['server.auth.otpAccountRateLimited'].replace('{seconds}', String(s)),
    account_daily_limit: () => serverAuthRu['server.auth.otpAccountDailyLimit'],
    phone_blocked: () => serverAuthRu['server.auth.otpPhoneBlocked'],
    limiter_unavailable: () => serverCommonRu['server.common.rateLimitUnavailable'],
};

/**
 * The public fields of a denial: 503 when the limiter is down (already logged by the limiter), else
 * 429 with the seconds until a retry can help. The service cap is a 429 too: its cause is logged above.
 */
export function whatsAppOtpDenialFields(denial: WhatsAppOtpDenial) {
    const unavailable = denial.reason === 'limiter_unavailable';
    return {
        status: unavailable ? 503 : 429,
        error: unavailable ? 'service_unavailable' : 'rate_limit',
        message: MESSAGES[denial.reason](denial.retryAfterSec),
        details: { code: denial.reason, retryAfter: denial.retryAfterSec },
    };
}

export function whatsAppOtpDenialResponse(denial: WhatsAppOtpDenial): NextResponse {
    const { status, error, message, details } = whatsAppOtpDenialFields(denial);
    const response = status === 503 ? alreadyReportedUnavailableResponse(message) : createErrorResponse(error, message, details, status);
    response.headers.set('Retry-After', String(denial.retryAfterSec));
    return response;
}

/** The public answer for a phone that cannot receive codes. */
export function whatsAppOtpPhoneRefusal(reason: 'invalid' | 'country') {
    return reason === 'country'
        ? { status: 400, error: 'validation', message: serverAuthRu['server.auth.otpCountryNotSupported'], details: { code: 'country_not_supported' } }
        : { status: 400, error: 'validation', message: serverAuthRu['server.auth.whatsappNumberFormatInvalid'], details: { code: 'invalid_phone' } };
}
