import { bookingLimitErrorKey } from '@core-domain/booking';
import { ApiError } from '@shared-client/api';

import type { Locale } from '../i18n/locale';
import { createTranslate, type Translate } from '../i18n/translate';

/** Russian, for callers outside a screen (tests, logging) that pass no `t`. */
const translateRu: Translate = createTranslate('ru');

type ErrorLike = {
    message?: unknown;
    name?: unknown;
    status?: unknown;
};

function asErrorLike(error: unknown): ErrorLike | null {
    if (error instanceof Error) {
        return error as Error & ErrorLike;
    }
    return error && typeof error === 'object' ? (error as ErrorLike) : null;
}

export function getRawErrorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === 'string') return error;

    const message = asErrorLike(error)?.message;
    return typeof message === 'string' ? message : '';
}

function getStatus(error: unknown): number | undefined {
    const status = asErrorLike(error)?.status;
    if (typeof status === 'number') return status;

    const match = getRawErrorMessage(error).match(/\b(?:HTTP\s*)?([45]\d{2})\b/i);
    return match ? Number(match[1]) : undefined;
}

/** The `error` code of an API answer ({ ok: false, error, message }), kept in ApiError.details. */
export function getApiErrorCode(error: unknown): string | undefined {
    const details = (asErrorLike(error) as { details?: unknown } | null)?.details;
    if (!details || typeof details !== 'object') return undefined;
    const code = (details as { error?: unknown }).error;
    return typeof code === 'string' ? code : undefined;
}

/**
 * The text of a booking limit refusal (guest limits, 60-day horizon; the website shows the same
 * dictionary texts), or null when the error is something else.
 */
export function getBookingLimitMessage(error: unknown, t: Translate = translateRu): string | null {
    const key = bookingLimitErrorKey(getApiErrorCode(error));
    return key ? t(key) : null;
}

/**
 * Security package 2: with Turnstile ON the server asks a new guest booking for a widget token
 * (captcha_required / captcha_failed). The app has no widget, so it asks the guest to sign in
 * (a signed-in booking needs no captcha). null for anything else.
 */
export function getGuestCaptchaMessage(error: unknown, t: Translate = translateRu): string | null {
    const code = getApiErrorCode(error);
    return code === 'captcha_required' || code === 'captcha_failed' ? t('booking.error.guestCaptchaSignIn') : null;
}

const WHATSAPP_OTP_LIMIT_KEYS = {
    phone_rate_limit: 'auth.whatsapp.limit.phoneRate',
    phone_daily_limit: 'auth.whatsapp.limit.phoneDaily',
    phone_blocked: 'auth.whatsapp.limit.phoneBlocked',
    address_daily_limit: 'auth.whatsapp.limit.addressDaily',
    global_daily_cap: 'auth.whatsapp.limit.serviceCap',
    country_not_supported: 'auth.whatsapp.limit.country',
    account_rate_limit: 'auth.whatsapp.limit.accountRate',
    account_daily_limit: 'auth.whatsapp.limit.accountDaily',
} as const;

/**
 * The text of a WhatsApp code limit (security package 1: per phone, per account, wrong codes, per
 * address, the service's daily cap, allowed countries) from the answer's details.code, or null for anything else.
 * The error is an ApiError (details = the answer) or an Error carrying `code` = details.code.
 */
export function getWhatsAppOtpLimitMessage(error: unknown, t: Translate = translateRu): string | null {
    const own = (asErrorLike(error) as { code?: unknown } | null)?.code;
    const details = (asErrorLike(error) as { details?: { details?: { code?: unknown } } } | null)?.details?.details;
    const code = typeof own === 'string' ? own : details?.code;
    if (typeof code !== 'string' || !Object.prototype.hasOwnProperty.call(WHATSAPP_OTP_LIMIT_KEYS, code)) return null;
    return t(WHATSAPP_OTP_LIMIT_KEYS[code as keyof typeof WHATSAPP_OTP_LIMIT_KEYS]);
}

/** The HTTP status of an API error (ApiError.status) only; undefined for a lost connection or a timeout. */
export function getApiErrorStatus(error: unknown): number | undefined {
    const status = asErrorLike(error)?.status;
    return typeof status === 'number' ? status : undefined;
}

function hasCyrillic(value: string): boolean {
    return /[А-Яа-яЁё]/.test(value);
}

/**
 * Written in the script of the UI language. ru and ky: it has Cyrillic, as before translations.
 * en: most of its letters are Latin, so an English text naming a Cyrillic business is English and a
 * Russian text naming a Latin one is not.
 */
function isInScriptOf(value: string, locale: Locale): boolean {
    if (locale !== 'en') return hasCyrillic(value);
    const latin = value.match(/[A-Za-z]/g)?.length ?? 0;
    const cyrillic = value.match(/[А-Яа-яЁёҢңӨөҮү]/g)?.length ?? 0;
    return latin > cyrillic;
}

function isTechnicalMessage(value: string): boolean {
    return [
        /\btypeerror\b/i,
        /\bsyntaxerror\b/i,
        /\bnetwork request failed\b/i,
        /\bfailed to fetch\b/i,
        /\bnetworkerror\b/i,
        /\bhttp\s*[45]\d{2}\b/i,
        /\b(jwt|postgrest|pgrst\d+|supabase)\b/i,
        /\b(stack|trace|exception)\b/i,
        /\bundefined\b|\bnull\b/i,
        /<html|<!doctype/i,
    ].some((pattern) => pattern.test(value));
}

/**
 * The account is blocked (KEZEK-MOBILE-2). A suspended user's new session is refused by the
 * `kezek_lifecycle_session` trigger on auth.sessions (USER_SUSPENDED); GoTrue hides the cause and
 * answers 500 "Database error granting user" (the SDK even calls it retryable). An Auth ban answers
 * 400 with the code `user_banned`. Either way, retrying cannot help.
 */
export function isAccountSuspendedError(error: unknown): boolean {
    const errorLike = asErrorLike(error) as (ErrorLike & { code?: unknown }) | null;
    if (!errorLike) return false;
    if (errorLike.code === 'user_banned') return true;
    return errorLike.status === 500 && /database error granting user/i.test(getRawErrorMessage(error));
}

export function isNetworkError(error: unknown): boolean {
    return /network|failed to fetch|internet|соединени|сети/i.test(getRawErrorMessage(error));
}

/**
 * No answer about the booking came: the connection broke, the server was late, or its answer said nothing of the visit. The visit may be
 * booked; the same press sends the same request again, so there will be no second one.
 */
export function isAnswerLost(error: unknown): boolean {
    if (!(error instanceof ApiError)) return isNetworkError(error);
    return error.status === undefined || (error.status >= 500 && getApiErrorCode(error) !== 'service_unavailable');
}

export function isAuthError(error: unknown): boolean {
    const status = getStatus(error);
    return (
        status === 401 ||
        /unauthorized|not authenticated|jwt|session expired|401|требуется авторизац|сессия истек/i.test(
            getRawErrorMessage(error),
        )
    );
}

/**
 * A message for the user. `t` is the screen's translator (`useLanguage().t`); without it the
 * text is Russian. The error's own message is shown when it is readable: written in the script of
 * `t.locale` (Cyrillic for ru and ky, Latin for en) and not technical. That keeps a server answer
 * in the app's language and a client error thrown with t() text. The fallback is already
 * translated by the caller.
 */
export function getErrorMessage(
    error: unknown,
    fallbackMessage?: string,
    t: Translate = translateRu,
): string {
    const errorLike = asErrorLike(error);
    const rawMessage = getRawErrorMessage(error).trim();
    const status = getStatus(error);
    const readable = rawMessage !== '' && isInScriptOf(rawMessage, t.locale) && !isTechnicalMessage(rawMessage);

    if (isAccountSuspendedError(error)) {
        return t('auth.error.accountSuspended');
    }
    if (
        errorLike?.name === 'TimeoutError' ||
        /timed out|timeout|время ожидания/i.test(rawMessage)
    ) {
        return t('cabinet.error.timeout');
    }
    if (isNetworkError(error)) {
        return t('cabinet.error.network');
    }
    if (status === 401 || isAuthError(error)) {
        return t('cabinet.error.sessionExpired');
    }
    if (status === 403) {
        return t('cabinet.error.forbidden');
    }
    if (status === 404 || /\bnot found\b/i.test(rawMessage)) {
        return t('cabinet.error.notFound');
    }
    if (status === 409 || /\bconflict\b|already exists|duplicate/i.test(rawMessage)) {
        // A 409 is often a business refusal (SQL PT409: a review is required, the plan price changed,
        // the key was used for another sale) whose text says what to do; "refresh and try again" is
        // only the fallback for a bare conflict (MOBILE M7).
        return status === 409 && readable ? rawMessage : t('cabinet.error.conflict');
    }
    if (status === 400 || status === 422) {
        return readable ? rawMessage : t('cabinet.error.invalidInput');
    }
    if (status !== undefined && status >= 500) {
        return t('cabinet.error.unavailable');
    }
    if (/rate limit|too many requests/i.test(rawMessage) || status === 429) {
        return t('cabinet.error.rateLimited');
    }
    if (readable) {
        return rawMessage;
    }

    return fallbackMessage ?? t('cabinet.error.default');
}
