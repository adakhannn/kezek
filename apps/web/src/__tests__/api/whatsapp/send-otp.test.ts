/**
 * Тесты для /api/whatsapp/send-otp
 * Отправка OTP кода на WhatsApp для подтверждения номера
 */

import { POST } from '@/app/api/whatsapp/send-otp/route';
import { createMockRequest, createMockSupabase, expectSuccessResponse, expectErrorResponse } from '../testHelpers';

import { normalizePhoneToE164 } from '@/lib/senders/sms';
import { sendWhatsApp } from '@/lib/senders/whatsapp';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';

// Мокаем зависимости
jest.mock('@/lib/env', () => ({
    ...jest.requireActual('@/lib/env'),
    getWhatsAppAuthTemplateName: () => 'test_auth_template',
    getWhatsAppAuthTemplateLanguage: () => 'ru',
}));

jest.mock('@/lib/senders/sms', () => ({
    normalizePhoneToE164: jest.fn(),
}));

jest.mock('@/lib/senders/whatsapp', () => ({
    sendWhatsApp: jest.fn(),
}));

jest.mock('@/lib/supabaseHelpers', () => ({
    createSupabaseServerClient: jest.fn(),
    createSupabaseAdminClient: jest.fn(),
}));

jest.mock('@/lib/rateLimit', () => ({
    // The real shared limiter (in-process outside production) charges the OTP send limits.
    ...jest.requireActual('@/lib/rateLimit'),
    routeRateLimit: jest.requireActual('@/lib/rateLimit').routeRateLimit,
    withRateLimit: jest.fn((req, config, handler) => handler()),
    RateLimitConfigs: {
        auth: {},
    },
}));

describe('/api/whatsapp/send-otp', () => {
    const mockSupabase = createMockSupabase();
    const updateUserById = jest.fn();

    beforeEach(() => {
        jest.clearAllMocks();

        (createSupabaseServerClient as jest.Mock).mockResolvedValue(mockSupabase);
        updateUserById.mockResolvedValue({ data: {}, error: null });
        (createSupabaseAdminClient as jest.Mock).mockReturnValue({ auth: { admin: { updateUserById } } });
    });

    describe('Авторизация', () => {
        test('должен вернуть 401 если пользователь не авторизован', async () => {
            mockSupabase.auth.getUser.mockResolvedValue({
                data: {
                    user: null,
                },
                error: null,
            });

            const req = createMockRequest('http://localhost/api/whatsapp/send-otp', {
                method: 'POST',
            });

            const res = await POST(req);
            await expectErrorResponse(res, 401);
        });
    });

    describe('Валидация', () => {
        test('должен вернуть 400 если номер телефона не указан в профиле', async () => {
            mockSupabase.auth.getUser.mockResolvedValue({
                data: {
                    user: {
                        id: 'user-id',
                    },
                },
                error: null,
            });

            mockSupabase.from.mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                eq: jest.fn().mockReturnThis(),
                maybeSingle: jest.fn().mockResolvedValue({
                    data: {
                        whatsapp_phone: null,
                        whatsapp_verified: false,
                    },
                    error: null,
                }),
            });

            const req = createMockRequest('http://localhost/api/whatsapp/send-otp', {
                method: 'POST',
            });

            const res = await POST(req);
            await expectErrorResponse(res, 400, 'no_phone');
        });

        test('должен вернуть 400 если WhatsApp уже подтвержден', async () => {
            mockSupabase.auth.getUser.mockResolvedValue({
                data: {
                    user: {
                        id: 'user-id',
                    },
                },
                error: null,
            });

            mockSupabase.from.mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                eq: jest.fn().mockReturnThis(),
                maybeSingle: jest.fn().mockResolvedValue({
                    data: {
                        whatsapp_phone: '+996555123456',
                        whatsapp_verified: true, // Уже подтвержден
                    },
                    error: null,
                }),
            });

            (normalizePhoneToE164 as jest.Mock).mockReturnValue('+996555123456');

            const req = createMockRequest('http://localhost/api/whatsapp/send-otp', {
                method: 'POST',
                body: {
                    phone: '+996555123456',
                },
            });

            const res = await POST(req);
            await expectErrorResponse(res, 400, 'already_verified');
        });
    });

    describe('Успешная отправка', () => {
        test('должен успешно отправить OTP код', async () => {
            const phoneE164 = '+996555123456';

            mockSupabase.auth.getUser.mockResolvedValue({
                data: {
                    user: {
                        id: 'user-id',
                    },
                },
                error: null,
            });

            mockSupabase.from.mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                eq: jest.fn().mockReturnThis(),
                maybeSingle: jest.fn().mockResolvedValue({
                    data: {
                        whatsapp_phone: null,
                        whatsapp_verified: false,
                    },
                    error: null,
                }),
            });

            (normalizePhoneToE164 as jest.Mock).mockReturnValue(phoneE164);
            (sendWhatsApp as jest.Mock).mockResolvedValue(undefined);

            const req = createMockRequest('http://localhost/api/whatsapp/send-otp', {
                method: 'POST',
                body: {
                    phone: phoneE164,
                },
            });

            const res = await POST(req);
            const data = await expectSuccessResponse(res, 200);

            expect(data).toHaveProperty('ok', true);
            expect(sendWhatsApp).toHaveBeenCalled();

            // Код хранится только как HMAC в app_metadata (service role), не в user_metadata.
            expect(mockSupabase.auth.updateUser).not.toHaveBeenCalled();
            expect(updateUserById).toHaveBeenCalledWith('user-id', {
                app_metadata: {
                    whatsapp_link_otp: {
                        codeHash: expect.stringMatching(/^[a-f0-9]{64}$/),
                        phone: phoneE164,
                        expiresAt: expect.any(String),
                        attempts: 0,
                    },
                },
            });
            const sentText = (sendWhatsApp as jest.Mock).mock.calls[0][0].text as string;
            const sentCode = sentText.match(/(\d{6})/)?.[1];
            expect(sentCode).toBeDefined();
            expect(JSON.stringify(updateUserById.mock.calls)).not.toContain(sentCode);
        });
    });
});


