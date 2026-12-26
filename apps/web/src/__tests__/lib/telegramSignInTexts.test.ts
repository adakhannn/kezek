import { serverTelegramSignInEn } from '@/app/_components/i18n/dictionaries/serverTelegramSignIn.en';
import { serverTelegramSignInKy } from '@/app/_components/i18n/dictionaries/serverTelegramSignIn.ky';
import { serverTelegramSignInRu } from '@/app/_components/i18n/dictionaries/serverTelegramSignIn.ru';
import { cabinetEn } from '@/app/_components/i18n/dictionaries/cabinet.en';
import { cabinetKy } from '@/app/_components/i18n/dictionaries/cabinet.ky';
import { cabinetRu } from '@/app/_components/i18n/dictionaries/cabinet.ru';
import { sendTelegramBotMessage } from '@/lib/telegramBotApiService';
import { handleProfileLinkUpdate } from '@/lib/telegramProfileLinkWebhookService';
import { transitionProfileLink } from '@/lib/telegramProfileLinkService';
import { telegramLocale, telegramSignInText } from '@/lib/telegramSignInTexts';
import { handleWebLoginUpdate } from '@/lib/telegramWebLoginWebhookService';

jest.mock('@/lib/telegramBotApiService', () => ({ sendTelegramBotMessage: jest.fn(), answerTelegramCallbackQuery: jest.fn() }));
jest.mock('@/lib/telegramWebLoginService', () => ({ transitionWebLogin: jest.fn(async () => ({ status: 'pending' })), webLoginCode: () => 'ABC123' }));
jest.mock('@/lib/telegramProfileLinkService', () => ({
    ...jest.requireActual('@/lib/telegramProfileLinkService'),
    transitionProfileLink: jest.fn(async () => ({ status: 'pending' })),
}));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));

const token = 'a'.repeat(32);
const env = process.env;
beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...env, NEXT_PUBLIC_TELEGRAM_BOT_LOGIN_ENABLED: 'true', NEXT_PUBLIC_TELEGRAM_BOT_LINK_ENABLED: 'true' };
});
afterAll(() => { process.env = env; });

const start = (payload: string, language_code?: string) => ({
    message: { text: `/start ${payload}`, from: { id: 5, first_name: 'Test', language_code }, chat: { id: 5, type: 'private' } },
});
const said = () => jest.mocked(sendTelegramBotMessage).mock.calls[0][0];

test('the language of the Telegram app; Russian when it is another one or unknown', () => {
    expect(['ky', 'KY-kg', 'en-US', 'ru', 'tr', undefined].map((language_code) => telegramLocale({ language_code }))).toEqual(['ky', 'ky', 'en', 'ru', 'ru', 'ru']);
    expect(telegramLocale(undefined)).toBe('ru');
});

test.each([
    ['ky', 'Kelchi\'ге кирүү. Суроонун коду: ABC123', serverTelegramSignInKy],
    ['en', 'Sign-in to Kelchi. Request code: ABC123', serverTelegramSignInEn],
    ['ru', 'Вход в Kelchi. Код запроса: ABC123', serverTelegramSignInRu],
] as const)('website sign-in asks in %s, with the code and buttons of the same language', async (code, text, dictionary) => {
    await handleWebLoginUpdate(start(`kw1_${token}`, code));
    expect(said().text).toContain(text);
    expect(said().replyMarkup?.inline_keyboard.flat().map((button) => button.text)).toEqual([
        dictionary['server.telegramSignIn.web.confirmButton'], dictionary['server.telegramSignIn.button.cancel'],
    ]);
});

test('connecting a profile: the refusal is in the language of the person too', async () => {
    jest.mocked(transitionProfileLink).mockResolvedValueOnce({ error: 'expired' } as never);
    await handleProfileLinkUpdate(start(`kl1_${token}`, 'en'));
    expect(said().text).not.toMatch(/[А-Яа-я]/);
});

test('a text names the buttons as they are written, and a value cannot bring its own placeholder', () => {
    for (const [locale, dictionary, cabinet] of [['ru', serverTelegramSignInRu, cabinetRu], ['ky', serverTelegramSignInKy, cabinetKy], ['en', serverTelegramSignInEn, cabinetEn]] as const) {
        expect(dictionary['server.telegramSignIn.ask']).toContain(dictionary['server.telegramSignIn.button.cancel']);
        expect(dictionary['server.telegramSignIn.link.confirmed']).toContain(cabinet['cabinet.telegramLink.finish']);
        expect(telegramSignInText(locale, 'ask', { app: '{time}', time: 'T', region: 'R', device: 'D' })).toContain('{time}');
    }
});
