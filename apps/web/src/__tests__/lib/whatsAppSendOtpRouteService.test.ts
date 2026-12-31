import { __resetSharedCountersForTests } from '@/lib/rateLimitShared';
import { runWhatsAppSendOtpRoute } from '@/lib/whatsAppSendOtpRouteService';

const mockHasSecret = jest.fn(() => true);
jest.mock('@/lib/env', () => ({
    ...jest.requireActual('@/lib/env'),
    getWhatsAppAuthTemplateName: () => 'test_auth_template',
    getWhatsAppAuthTemplateLanguage: () => 'ru',
    getWhatsAppOtpTemplateTranslation: (locale: string) => (locale === 'ky' ? 'ky_KG' : ''),
    hasUsableWhatsAppOtpHashSecret: () => mockHasSecret(),
}));

jest.mock('@/lib/supabaseHelpers', () => ({
    createSupabaseAdminClient: jest.fn(),
}));

jest.mock('@/lib/senders/sms', () => ({
    normalizePhoneToE164: jest.fn(),
}));

jest.mock('@/lib/senders/whatsapp', () => ({
    sendWhatsApp: jest.fn(),
}));

jest.mock('@/lib/whatsAppSendOtpService', () => ({
    sendProfileWhatsAppOtp: jest.fn(),
}));

import { normalizePhoneToE164 } from '@/lib/senders/sms';
import { hashWhatsappOtp } from '@/lib/whatsAppOtpHash';
import { sendProfileWhatsAppOtp } from '@/lib/whatsAppSendOtpService';

describe('whatsAppSendOtpRouteService', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockHasSecret.mockReturnValue(true);
    });

    test('fails closed without a usable OTP hash secret', async () => {
        mockHasSecret.mockReturnValue(false);

        const result = await runWhatsAppSendOtpRoute({ supabase: {} as never, phone: '+996555123456' });

        expect(result).toMatchObject({ ok: false, status: 503, details: { code: 'otp_secret_not_configured' } });
        expect(sendProfileWhatsAppOtp).not.toHaveBeenCalled();
    });

    test('delegates profile OTP flow with route dependencies', async () => {
        const supabase = { auth: { getUser: jest.fn() }, from: jest.fn() };
        const otpStore = { save: jest.fn(), load: jest.fn(), clear: jest.fn() };
        (sendProfileWhatsAppOtp as jest.Mock).mockResolvedValue({
            ok: true,
            data: { message: 'Код отправлен на WhatsApp' },
        });

        const result = await runWhatsAppSendOtpRoute({
            supabase: supabase as never,
            phone: '+996555123456',
            otpStore,
            locale: 'ky',
        });

        expect(sendProfileWhatsAppOtp).toHaveBeenCalledWith({
            supabase,
            phone: '+996555123456',
            normalizePhone: normalizePhoneToE164,
            sendMessage: expect.any(Function),
            authTemplateName: 'test_auth_template',
            authTemplateLanguage: 'ky_KG',
            requireTemplate: true,
            otpStore,
            hashOtp: hashWhatsappOtp,
            reserveSend: expect.any(Function),
        });
        expect(result).toEqual({
            ok: true,
            data: { message: 'Код отправлен на WhatsApp' },
        });
    });

    test('the codes of a profile are counted for the address they are asked from', async () => {
        __resetSharedCountersForTests();
        (sendProfileWhatsAppOtp as jest.Mock).mockResolvedValue({ ok: true, data: { message: 'sent' } });
        const otpStore = { save: jest.fn(), load: jest.fn(), clear: jest.fn() };
        await runWhatsAppSendOtpRoute({ supabase: {} as never, phone: '+996555123456', otpStore, address: '203.0.113.7' });
        const { reserveSend } = (sendProfileWhatsAppOtp as jest.Mock).mock.calls[0][0];

        for (let i = 0; i < 20; i += 1) {
            expect(await reserveSend({ phone: `+9965550000${10 + i}`, userId: `user-${i}` })).toBeNull();
        }
        expect(await reserveSend({ phone: '+996555000099', userId: 'user-99' })).toMatchObject({ details: { code: 'address_daily_limit' } });
    });
});
