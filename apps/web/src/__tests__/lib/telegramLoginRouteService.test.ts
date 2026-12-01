import { runTelegramLoginRoute } from '@/lib/telegramLoginRouteService';

jest.mock('@/lib/env', () => ({
    getSupabaseUrl: jest.fn(() => 'http://localhost:54321'),
    getSupabaseServiceRoleKey: jest.fn(() => 'service-role-key'),
}));

jest.mock('@/lib/telegram/verify', () => ({
    verifyTelegramAuthOnce: jest.fn(),
    normalizeTelegramData: jest.fn(),
}));

jest.mock('@/lib/telegramLoginService', () => ({
    handleTelegramLogin: jest.fn(),
}));

jest.mock('@supabase/supabase-js', () => ({
    createClient: jest.fn(),
}));

import { getSupabaseServiceRoleKey } from '@/lib/env';
import { normalizeTelegramData, verifyTelegramAuthOnce } from '@/lib/telegram/verify';
import { handleTelegramLogin } from '@/lib/telegramLoginService';
import { createClient } from '@supabase/supabase-js';

describe('telegramLoginRouteService', () => {
    const admin = { auth: { admin: {} }, from: jest.fn() };

    beforeEach(() => {
        jest.clearAllMocks();
        (getSupabaseServiceRoleKey as jest.Mock).mockReturnValue('service-role-key');
        (createClient as jest.Mock).mockReturnValue(admin);
        (verifyTelegramAuthOnce as jest.Mock).mockResolvedValue({ ok: true });
        (normalizeTelegramData as jest.Mock).mockReturnValue({
            telegram_id: 123456789,
            full_name: 'Test User',
            telegram_username: 'testuser',
            telegram_photo_url: null,
        });
    });

    test('returns validation error for missing required fields', async () => {
        const result = await runTelegramLoginRoute({} as never);

        expect(result).toEqual({
            ok: false,
            status: 400,
            error: 'validation',
            message: 'Недостаточно данных от Telegram',
            details: { code: 'missing_data' },
        });
    });

    test('returns service_unavailable when service role key is missing', async () => {
        (getSupabaseServiceRoleKey as jest.Mock).mockImplementation(() => {
            throw new Error('missing service key');
        });

        const result = await runTelegramLoginRoute({
            id: 123,
            hash: 'hash',
            auth_date: Date.now(),
        });

        expect(result).toEqual({
            ok: false,
            status: 503,
            error: 'service_unavailable',
            message: 'Вход через Telegram временно недоступен. Обратитесь к администратору сайта.',
            details: { code: 'service_key_missing' },
        });
    });

    test('delegates to telegram login service for valid payload', async () => {
        (handleTelegramLogin as jest.Mock).mockResolvedValue({
            ok: true,
            data: {
                userId: 'user-1',
                accessToken: 'access-token',
                refreshToken: 'refresh-token',
                redirect: '/',
                linkage: 'existing',
            },
        });

        const result = await runTelegramLoginRoute({
            id: 123456789,
            hash: 'valid-hash',
            auth_date: Date.now(),
        });

        expect(createClient).toHaveBeenCalledWith('http://localhost:54321', 'service-role-key',
            expect.objectContaining({ auth: expect.objectContaining({ persistSession: false }) }));
        expect(handleTelegramLogin).toHaveBeenCalled();
        expect(result).toEqual({
            ok: true,
            payload: {
                userId: 'user-1',
                accessToken: 'access-token',
                refreshToken: 'refresh-token',
                redirect: '/',
                linkage: 'existing',
            },
        });
    });

    test.each([
        ['auth_expired', 401, 'auth', 'Данные Telegram устарели. Войдите через Telegram ещё раз.'],
        ['auth_replayed', 409, 'conflict', 'Эти данные Telegram уже использованы. Войдите через Telegram ещё раз.'],
        ['unavailable', 503, 'service_unavailable', 'Вход через Telegram временно недоступен. Обратитесь к администратору сайта.'],
    ])('a %s payload is refused before any session is created', async (code, status, error, message) => {
        (verifyTelegramAuthOnce as jest.Mock).mockResolvedValue({ ok: false, code });

        const result = await runTelegramLoginRoute({ id: 123456789, hash: 'a'.repeat(64), auth_date: 1 });

        expect(result).toEqual({ ok: false, status, error, message, details: { code } });
        expect(verifyTelegramAuthOnce).toHaveBeenCalledWith('login', expect.objectContaining({ id: 123456789 }));
        expect(handleTelegramLogin).not.toHaveBeenCalled();
    });
});
