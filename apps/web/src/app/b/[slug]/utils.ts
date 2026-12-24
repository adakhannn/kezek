/**
 * Утилиты для формы бронирования
 */

import { bookingLimitErrorKey } from '@core-domain/booking';

import { logWarn } from '@/lib/log';

/**
 * Форматирует ошибку для отображения пользователю
 */
type ErrorWithDetails = {
    message?: string;
    details?: string;
    hint?: string;
    code?: string;
    /** The HTTP status of the booking endpoints' answer. */
    status?: number;
};

export function fmtErr(e: unknown, t: (key: string, fallback?: string) => string): string {
    if (e && typeof e === 'object') {
        const errorObj = e as ErrorWithDetails;
        const rawMessage = errorObj.message || '';

        if (isAnswerLost(e)) return t('booking.error.noAnswer');
        // Not an answer of the booking endpoints (a gateway, a firewall): it has nothing a client could read.
        if (typeof errorObj.status === 'number' && !errorObj.code) return t('booking.error.technical');

        // The booking limits (20261201090000): a friendly text in the page language, never the raw answer.
        const limitKey = bookingLimitErrorKey(errorObj.code);
        if (limitKey) {
            return t(limitKey);
        }

        if (errorObj.code === 'booking_slot_unavailable') {
            return t('booking.error.slotUnavailable', 'Это время уже занято. Выберите другое.');
        }

        // Security package 2: the Turnstile check of the guest booking.
        if (errorObj.code === 'captcha_required' || errorObj.code === 'captcha_failed') {
            return t('booking.guest.captchaFailed');
        }

        // Пользовательский текст для частых бизнес-ошибок
        if (rawMessage.includes('is not assigned to branch')) {
            return t('booking.error.masterNotAssigned', 'В этот день мастер работает в другом филиале. Выберите другой день или мастера.');
        }

        if (errorObj.message) {
            // Clients see the message only; database details, hints and codes
            // are for debugging and stay in the log.
            if (errorObj.details || errorObj.hint || errorObj.code) {
                logWarn('Booking', 'Booking error details', {
                    details: errorObj.details, hint: errorObj.hint, code: errorObj.code,
                });
            }
            return errorObj.message;
        }
    }
    if (e instanceof Error) return e.message;
    try {
        return JSON.stringify(e);
    } catch {
        return String(e);
    }
}

/** A refusal by a booking limit (guest limits, horizon): expected, shown to the visitor, not a fault. */
export function isBookingLimitError(e: unknown): boolean {
    return Boolean(e && typeof e === 'object' && bookingLimitErrorKey((e as { code?: unknown }).code));
}

/** Somebody else has taken the time: expected, the free times are shown again. */
export function isSlotUnavailableError(e: unknown): boolean {
    return Boolean(e && typeof e === 'object' && (e as { code?: unknown }).code === 'booking_slot_unavailable');
}

/** A refusal by the guest booking captcha (captcha_required / captcha_failed): expected, not a fault. */
export function isCaptchaError(e: unknown): boolean {
    const code = e && typeof e === 'object' ? (e as { code?: unknown }).code : undefined;
    return code === 'captcha_required' || code === 'captcha_failed';
}

/**
 * Проверяет, является ли ошибка сетевой (например, недоступен интернет или сервер)
 */
type ErrorWithCode = {
    code?: string;
};

export function isNetworkError(e: unknown): boolean {
    if (e instanceof TypeError) {
        // Fetch в браузере выбрасывает TypeError при проблемах сети / CORS
        return true;
    }
    if (e && typeof e === 'object' && 'code' in e) {
        const errorWithCode = e as ErrorWithCode;
        // Некоторые драйверы могут использовать такие коды для сетевых ошибок
        if (errorWithCode.code === 'ECONNABORTED' || errorWithCode.code === 'ECONNREFUSED' || errorWithCode.code === 'ENETUNREACH') {
            return true;
        }
    }
    return false;
}

/**
 * No answer about the booking came: the connection broke, the server was late, or its answer said nothing of the visit. The visit may be
 * booked; the same press sends the same request again, so there will be no second one.
 */
export function isAnswerLost(e: unknown): boolean {
    if (isNetworkError(e)) return true;
    const { status, code } = (e && typeof e === 'object' ? e : {}) as ErrorWithDetails;
    return typeof status === 'number' && (status < 400 || (status >= 500 && code !== 'service_unavailable'));
}

/**
 * Универсальный helper для повторной попытки при сетевых ошибках
 */
export async function withNetworkRetry<T>(
    fn: () => Promise<T>,
    options?: { retries?: number; delayMs?: number; scope?: string }
): Promise<T> {
    const retries = options?.retries ?? 1;
    const delayMs = options?.delayMs ?? 500;
    const scope = options?.scope ?? 'BookingFlow';

    let attempt = 0;

    while (true) {
        try {
            return await fn();
        } catch (e) {
            if (isNetworkError(e) && attempt < retries) {
                attempt += 1;
                const { logError } = await import('@/lib/log');
                logError(scope, `Network error, retrying attempt ${attempt}/${retries}`, e);
                await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
                continue;
            }
            throw e;
        }
    }
}

