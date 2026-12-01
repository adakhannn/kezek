import type { TelegramAuthOnceCheck } from './verify';

type FailureCode = Extract<TelegramAuthOnceCheck, { ok: false }>['code'];

export type TelegramAuthFailure = {
    ok: false;
    status: 400 | 401 | 409 | 503;
    error: 'validation' | 'auth' | 'conflict' | 'service_unavailable';
    message: string;
    details: { code: string };
};

/**
 * The answer for a rejected Login Widget payload: a stable `details.code` and a Russian message that
 * lib/serverMessages translates (server.auth.* dictionaries). `unavailableMessage` is the route's own
 * "temporarily unavailable" text for a missing bot token or shared store.
 */
export function telegramAuthFailure(code: FailureCode, unavailableMessage: string): TelegramAuthFailure {
    switch (code) {
        case 'auth_expired':
            return { ok: false, status: 401, error: 'auth', details: { code },
                message: 'Данные Telegram устарели. Войдите через Telegram ещё раз.' };
        case 'auth_replayed':
            return { ok: false, status: 409, error: 'conflict', details: { code },
                message: 'Эти данные Telegram уже использованы. Войдите через Telegram ещё раз.' };
        case 'not_configured':
        case 'unavailable':
            return { ok: false, status: 503, error: 'service_unavailable', details: { code },
                message: unavailableMessage };
        case 'invalid_signature':
        default:
            return { ok: false, status: 400, error: 'validation', details: { code: 'invalid_signature' },
                message: 'Неверная подпись данных Telegram' };
    }
}
