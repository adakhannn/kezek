import { getServiceClient } from '@/lib/supabaseService';
import {
    normalizeTelegramData,
    verifyTelegramAuthOnce,
    type TelegramAuthData,
} from '@/lib/telegram/verify';
import { telegramAuthFailure } from '@/lib/telegram/verifyFailure';
import { handleTelegramLogin } from '@/lib/telegramLoginService';

type Failure = {
    ok: false;
    status: 400 | 401 | 409 | 503 | 500;
    error: 'validation' | 'auth' | 'conflict' | 'service_unavailable' | 'internal';
    message: string;
    details?: Record<string, unknown>;
};

type Success = {
    ok: true;
    payload: {
        userId: string;
        accessToken: string;
        refreshToken: string;
        redirect: '/';
        linkage: 'existing' | 'created';
    };
};

export type TelegramLoginRouteResult = Failure | Success;

export async function runTelegramLoginRoute(
    body: TelegramAuthData,
): Promise<TelegramLoginRouteResult> {
    let admin: Parameters<typeof handleTelegramLogin>[0]['admin'];

    try {
        admin = getServiceClient();
    } catch {
        return {
            ok: false,
            status: 503,
            error: 'service_unavailable',
            message: 'Вход через Telegram временно недоступен. Обратитесь к администратору сайта.',
            details: { code: 'service_key_missing' },
        };
    }

    if (!body || !body.id || !body.hash || !body.auth_date) {
        return {
            ok: false,
            status: 400,
            error: 'validation',
            message: 'Недостаточно данных от Telegram',
            details: { code: 'missing_data' },
        };
    }

    const check = await verifyTelegramAuthOnce('login', body);
    if (!check.ok) {
        return telegramAuthFailure(check.code, 'Вход через Telegram временно недоступен. Обратитесь к администратору сайта.');
    }

    const normalized = normalizeTelegramData(body);
    const result = await handleTelegramLogin({
        admin,
        normalized,
    });

    if (!result.ok) {
        return {
            ok: false,
            status: result.status as 500,
            error: result.error as 'internal',
            message: result.message,
            details: result.details as Record<string, unknown> | undefined,
        };
    }

    return {
        ok: true,
        payload: result.data,
    };
}
