/** B-007: the code message goes in the language of the screen, and a missing translation never costs the sign-in. */
import { sendWhatsApp, WhatsAppSendError } from '@/lib/senders/whatsapp';
import { runWhatsAppMobileStartHttp } from '@/lib/whatsAppMobileStartHttpService';
import { runWhatsAppMobileStartRoute } from '@/lib/whatsAppMobileStartRouteService';
import { sendWhatsAppOtpTemplate, whatsAppOtpTemplateLanguage } from '@/lib/whatsAppOtpTemplate';
import { runWhatsAppSendOtpHttp } from '@/lib/whatsAppSendOtpHttpService';

jest.mock('@/lib/senders/whatsapp', () => ({ ...jest.requireActual('@/lib/senders/whatsapp'), sendWhatsApp: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAdminClient: jest.fn() }));
jest.mock('@/lib/whatsAppOtpLimits', () => ({ ...jest.requireActual('@/lib/whatsAppOtpLimits'), reserveWhatsAppOtpSend: jest.fn().mockResolvedValue(null) }));
jest.mock('@/lib/whatsAppMobileMetricsService', () => ({ trackWhatsAppMobileMetric: jest.fn() }));
jest.mock('@/lib/requestAuthContext', () => ({ createRequestSupabaseClient: jest.fn() }));
jest.mock('@/lib/profileWhatsAppOtpStore', () => ({
    ...jest.requireActual('@/lib/profileWhatsAppOtpStore'), createProfileWhatsAppOtpStore: () => ({ save: jest.fn() }),
}));
const mockRequest: { header: string | null; cookie: string | null } = { header: null, cookie: null };
jest.mock('next/headers', () => ({
    headers: async () => ({ get: () => mockRequest.header }),
    cookies: async () => ({ get: () => (mockRequest.cookie ? { value: mockRequest.cookie } : undefined) }),
}));
import { createRequestSupabaseClient } from '@/lib/requestAuthContext';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';

const originalEnv = process.env;
const sent = () => jest.mocked(sendWhatsApp).mock.calls.map(([message]) => message.template?.language);

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(sendWhatsApp).mockReset().mockResolvedValue(undefined);
    Object.assign(mockRequest, { header: null, cookie: null });
    process.env = { ...originalEnv, WHATSAPP_OTP_TEMPLATE_NAME: 'kezek_code', WHATSAPP_OTP_TEMPLATE_LANG: 'ru',
        WHATSAPP_OTP_TEMPLATE_LANG_KY: 'ky_KG', WHATSAPP_OTP_TEMPLATE_LANG_EN: 'en_US', WHATSAPP_OTP_HASH_SECRET: 'x'.repeat(40), SUPABASE_SERVICE_ROLE_KEY: 'synthetic' };
    delete process.env.WHATSAPP_OTP_TEMPLATE_LANG_RU;
});
afterAll(() => { process.env = originalEnv; });

const message = (language: string) => ({ to: '+996500574029', text: 'x', template: { name: 'kezek_code', language, components: [{ type: 'body' }] } });

test('the chosen language when its code is set, else the single language of before', () => {
    expect([whatsAppOtpTemplateLanguage('ky'), whatsAppOtpTemplateLanguage('en'), whatsAppOtpTemplateLanguage('ru'), whatsAppOtpTemplateLanguage(null)])
        .toEqual(['ky_KG', 'en_US', 'ru', 'ru']);
    delete process.env.WHATSAPP_OTP_TEMPLATE_LANG_KY;
    expect(whatsAppOtpTemplateLanguage('ky')).toBe('ru');
    // A template whose default is not Russian: Russian has its own code.
    process.env.WHATSAPP_OTP_TEMPLATE_LANG = 'en_US';
    process.env.WHATSAPP_OTP_TEMPLATE_LANG_RU = 'ru';
    expect([whatsAppOtpTemplateLanguage('ru'), whatsAppOtpTemplateLanguage('ky')]).toEqual(['ru', 'en_US']);
});

test.each([132001, 132015, 132016])('Meta has no usable translation (%s): the same code once more in the default language', async (code) => {
    jest.mocked(sendWhatsApp).mockRejectedValueOnce(new WhatsAppSendError('refused', code));
    await expect(sendWhatsAppOtpTemplate(message('ky_KG'), 'login')).resolves.toBe('ru');
    expect(sent()).toEqual(['ky_KG', 'ru']);
    expect(jest.mocked(sendWhatsApp).mock.calls[1][0].template?.components).toEqual([{ type: 'body' }]);
});

test('any other failure is not sent twice: the first message may have arrived', async () => {
    for (const error of [new WhatsAppSendError('limit', 130429), new WhatsAppSendError('no code', null), new Error('socket closed')]) {
        jest.mocked(sendWhatsApp).mockReset().mockRejectedValueOnce(error);
        await expect(sendWhatsAppOtpTemplate(message('ky_KG'), 'login')).rejects.toBe(error);
        expect(sendWhatsApp).toHaveBeenCalledTimes(1);
    }
    jest.mocked(sendWhatsApp).mockReset().mockRejectedValueOnce(new WhatsAppSendError('refused', 132001));
    await expect(sendWhatsAppOtpTemplate(message('ru'), 'login')).rejects.toThrow('refused');
    expect(sendWhatsApp).toHaveBeenCalledTimes(1);
});

const attempts = { from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: 'attempt', expires_at: '2035-01-01T00:00:00Z' }, error: null }) }) }) }) };
const signIn = () => runWhatsAppMobileStartHttp(new Request('http://localhost/api/auth/whatsapp/mobile/start', {
    method: 'POST', body: JSON.stringify({ phone: '+996500574029', codeChallenge: 'a'.repeat(64) }) }));

test.each([
    ['the header of the app or the sign-in page', { header: 'ky', cookie: 'en' }, 'ky_KG'],
    ['the website cookie of a page loaded before the header', { header: null, cookie: 'en' }, 'en_US'],
    ['no language (an old build)', { header: null, cookie: null }, 'ru'],
])('sign-in: %s', async (_name, request, language) => {
    jest.mocked(createSupabaseAdminClient).mockReturnValue(attempts as never);
    Object.assign(mockRequest, request);
    expect((await signIn()).status).toBe(200);
    expect(sent()).toEqual([language]);
});

test('sign-in survives a translation Meta does not have', async () => {
    jest.mocked(sendWhatsApp).mockRejectedValueOnce(new WhatsAppSendError('refused', 132001));
    const result = await runWhatsAppMobileStartRoute({ admin: attempts as never, phone: '+996500574029', codeChallenge: 'a'.repeat(64), locale: 'ky' });
    expect(result.ok).toBe(true);
    expect(sent()).toEqual(['ky_KG', 'ru']);
});

test('the code that links a number in the profile follows the language too', async () => {
    const profile = { select: () => profile, eq: () => profile, maybeSingle: async () => ({ data: null, error: null }) };
    jest.mocked(createRequestSupabaseClient).mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: 'user' } } }) }, from: () => profile } as never);
    mockRequest.header = 'en';
    const response = await runWhatsAppSendOtpHttp(new Request('http://localhost/api/whatsapp/send-otp', { method: 'POST', body: JSON.stringify({ phone: '+996500574029' }) }));
    expect(response.status).toBe(200);
    expect(sent()).toEqual(['en_US']);
});
