// apps/web/src/lib/telegram/verify.ts
import crypto from 'crypto';

import { logError, logWarn } from '../log';
import { consumeSharedBudgets } from '../rateLimitShared';

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;

/**
 * A Login Widget payload is accepted for 10 minutes after Telegram signed it (auth_date), plus 60 s of
 * clock skew either way; a date further in the future is rejected. Within that window one signed payload
 * is accepted once per purpose (login / link): its hash is claimed in the shared limiter store, so a
 * captured payload cannot be replayed on another Vercel instance. Security package 3B.
 */
export const TELEGRAM_AUTH_MAX_AGE_SEC = 10 * 60;
export const TELEGRAM_AUTH_CLOCK_SKEW_SEC = 60;
/** Longer than the whole accepted window, so a claim outlives every payload it blocks. */
export const TELEGRAM_AUTH_REPLAY_TTL_MS = 15 * 60 * 1000;

const HASH_RE = /^[a-f0-9]{64}$/i;

export type TelegramAuthData = {
    id: number;
    first_name?: string;
    last_name?: string;
    username?: string;
    photo_url?: string;
    auth_date: number;
    hash: string;
};

export type TelegramAuthCheck =
    | { ok: true }
    | { ok: false; code: 'not_configured' | 'invalid_signature' | 'auth_expired' };

export type TelegramAuthOnceCheck =
    | { ok: true }
    | { ok: false; code: 'not_configured' | 'invalid_signature' | 'auth_expired' | 'auth_replayed' | 'unavailable' };

function safeEqualHex(expected: string, received: string): boolean {
    const a = Buffer.from(expected.toLowerCase(), 'utf8');
    const b = Buffer.from(received.toLowerCase(), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Проверяет подпись и свежесть данных от Telegram Login Widget.
 * Документация: https://core.telegram.org/widgets/login#checking-authorization
 */
export function checkTelegramAuth(data: TelegramAuthData, nowMs = Date.now()): TelegramAuthCheck {
    if (!TELEGRAM_BOT_TOKEN) {
        logError('Telegram', 'TELEGRAM_BOT_TOKEN not configured');
        return { ok: false, code: 'not_configured' };
    }
    if (!data || typeof data !== 'object' || typeof data.hash !== 'string' || !HASH_RE.test(data.hash)) {
        logWarn('Telegram', 'Invalid hash');
        return { ok: false, code: 'invalid_signature' };
    }

    // 1) Свежесть: не старше 10 минут и не из будущего (с допуском на расхождение часов)
    const authDate = Number(data.auth_date);
    const nowSec = Math.floor(nowMs / 1000);
    if (!Number.isSafeInteger(authDate) || authDate <= 0
        || nowSec - authDate > TELEGRAM_AUTH_MAX_AGE_SEC + TELEGRAM_AUTH_CLOCK_SKEW_SEC
        || authDate - nowSec > TELEGRAM_AUTH_CLOCK_SKEW_SEC) {
        logWarn('Telegram', 'Auth data expired or dated in the future');
        return { ok: false, code: 'auth_expired' };
    }

    // 2) Собираем check_string
    const entries: [string, string][] = Object.entries(data)
        .filter(([key]) => key !== 'hash')
        .map(([key, value]) => [key, String(value)]);

    const checkString = entries
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, value]) => `${key}=${value}`)
        .join('\n');

    // 3) Считаем HMAC-SHA256(check_string, secret_key) и сравниваем за постоянное время
    const secretKey = crypto.createHash('sha256').update(TELEGRAM_BOT_TOKEN).digest();
    const hmac = crypto.createHmac('sha256', secretKey).update(checkString).digest('hex');

    if (!safeEqualHex(hmac, data.hash)) {
        logWarn('Telegram', 'Invalid hash');
        return { ok: false, code: 'invalid_signature' };
    }

    return { ok: true };
}

/** Signature and freshness only (no replay claim). */
export function verifyTelegramAuth(data: TelegramAuthData): boolean {
    return checkTelegramAuth(data).ok;
}

/**
 * Signature, freshness and one-time use: the first accepted use of a payload for `purpose` claims its
 * hash; a second use within the window is `auth_replayed`. A shared store that does not answer denies
 * (`unavailable`), like every other shared limit.
 */
export async function verifyTelegramAuthOnce(
    purpose: 'login' | 'link',
    data: TelegramAuthData,
): Promise<TelegramAuthOnceCheck> {
    const check = checkTelegramAuth(data);
    if (!check.ok) return check;
    const [claim] = await consumeSharedBudgets([{
        scope: `telegram-auth-once:${purpose}`,
        identity: data.hash.toLowerCase(),
        maxRequests: 1,
        windowMs: TELEGRAM_AUTH_REPLAY_TTL_MS,
    }]);
    if (claim?.unavailable) return { ok: false, code: 'unavailable' };
    if (!claim?.success) {
        logWarn('Telegram', 'Replayed auth data rejected');
        return { ok: false, code: 'auth_replayed' };
    }
    return { ok: true };
}

/**
 * Приводим данные Telegram к удобному виду для хранения в profiles.
 */
export function normalizeTelegramData(data: TelegramAuthData): {
    telegram_id: number;
    full_name: string | null;
    telegram_username: string | null;
    telegram_photo_url: string | null;
} {
    const fullName = [data.first_name, data.last_name].filter(Boolean).join(' ').trim() || null;

    return {
        telegram_id: data.id,
        full_name: fullName,
        telegram_username: data.username || null,
        telegram_photo_url: data.photo_url || null,
    };
}
