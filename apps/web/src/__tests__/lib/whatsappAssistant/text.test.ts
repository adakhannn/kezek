import { surelyKyrgyz } from '@/lib/bookingChat/text';
import { maskWhatsAppPhone, whatsAppAssistantDeployment, whatsAppPhoneHash } from '@/lib/whatsappAssistant/config';
import { whatsAppAssistantText } from '@/lib/whatsappAssistant/messages';
import { parseAssistantInbound } from '@/lib/whatsappAssistant/parse';
import { salonWhatsAppUrl } from '@/lib/whatsappAssistant/settings';
import {
    detectLocale, guestNameOf, isCancelText, isStartText, isStopText, isSwitchSalonText, salonCodeOf, textWithoutCode,
    toWhatsAppText,
} from '@/lib/whatsappAssistant/text';

/* «Запись через WhatsApp»: the salon code of the wa.me link, the text rules and the inbound parse. */

const ENV = { ...process.env };
const READY = {
    WHATSAPP_ASSISTANT_ENABLED: 'true', WHATSAPP_ACCESS_TOKEN: 'test-token-not-real', WHATSAPP_PHONE_NUMBER_ID: '1234567890',
    WHATSAPP_ASSISTANT_NUMBER: '+996 555 000 111', WHATSAPP_APP_SECRET: 'test-secret-not-real', WHATSAPP_ASSISTANT_HASH_SECRET: 'test-hash-secret-not-real-0123456789', WHATSAPP_VERIFY_TOKEN: 'test-verify-not-real',
    ASSISTANT_ENABLED: 'true', ANTHROPIC_API_KEY: 'test-key-not-real',
};
beforeEach(() => { process.env = { ...ENV, ...READY }; });
afterAll(() => { process.env = ENV; });

describe('salon code', () => {
    test('#k- and six characters of [a-z2-9], case-insensitive, anywhere in the text', () => {
        expect(salonCodeOf('Запись в «Тестовый бизнес 1» #k-abc234')).toBe('abc234');
        expect(salonCodeOf('#K-ABC234 хочу на завтра')).toBe('abc234');
        expect(salonCodeOf('#k-abc23')).toBeNull();
        expect(salonCodeOf('#k-abc2345')).toBeNull();
        expect(salonCodeOf('#k-abc0l1')).toBeNull();
        expect(textWithoutCode('Запись #k-abc234  на завтра')).toBe('Запись на завтра');
    });

    test('the link carries the code in the prefilled text in the page language; no number or a bad code, no link', () => {
        const url = salonWhatsAppUrl('abc234', 'Тестовый бизнес 1', 'ru');
        expect(url).toMatch(/^https:\/\/wa\.me\/996555000111\?text=/);
        expect(decodeURIComponent(url!.split('?text=')[1])).toBe('Запись в «Тестовый бизнес 1» #k-abc234');
        const salonCode = (u: string | null) => salonCodeOf(decodeURIComponent(u!.split('?text=')[1]));
        expect(salonCode(salonWhatsAppUrl('abc234', 'Salon', 'en'))).toBe('abc234');
        expect(salonCode(salonWhatsAppUrl('abc234', 'Salon', 'ky'))).toBe('abc234');
        expect(salonWhatsAppUrl('ABC', 'x', 'ru')).toBeNull();
        delete process.env.WHATSAPP_ASSISTANT_NUMBER;
        expect(salonWhatsAppUrl('abc234', 'x', 'ru')).toBeNull();
    });
});

describe('commands and language', () => {
    test('STOP / START / another salon / cancel in three languages', () => {
        for (const stop of ['STOP', 'стоп', 'Стоп!', 'токто', 'unsubscribe', '«стоп»', '“stop”.']) expect(isStopText(stop)).toBe(true);
        expect(isStopText('стоп-кран')).toBe(false);
        for (const start of ['START', 'старт', 'баштоо', '«старт»']) expect(isStartText(start)).toBe(true);
        for (const another of ['Другой салон', 'сменить салон', 'another salon', 'башка салон', 'салонду алмаштыруу']) expect(isSwitchSalonText(another)).toBe(true);
        for (const cancel of ['отмена', 'Нет', 'cancel', 'жок']) expect(isCancelText(cancel)).toBe(true);
    });

    test('another business: the neutral words are aliases, they stay whole-message commands and never read as an inbox command', () => {
        const aliases = [
            'другое заведение', 'Другое заведение!', 'сменить заведение', 'выбрать заведение', 'другое место',
            'another business', 'change the business', 'other place', 'башка жер', 'Башка тейлөө жайы', 'жерди алмаштыруу',
        ];
        for (const another of aliases) {
            expect([another, isSwitchSalonText(another)]).toEqual([another, true]);
            expect([another, isCancelText(another) || isStopText(another) || isStartText(another)]).toEqual([another, false]);
        }
        for (const other of ['другое время', 'башка күн', 'another day', 'у вас есть другое заведение в центре?', 'заведение']) {
            expect([other, isSwitchSalonText(other)]).toEqual([other, false]);
        }
        expect(detectLocale('другое заведение')).toBe('ru');
        expect(detectLocale('башка жер')).toBe('ky');
        expect(detectLocale('another business')).toBe('en');
    });

    test('reply language from the message: Kyrgyz letters or words, Latin = English, Cyrillic = Russian, nothing = keep', () => {
        expect(detectLocale('Эртең жазылууга болобу?')).toBe('ky');
        expect(detectLocale('Салам, канча турат?')).toBe('ky');
        expect(detectLocale('Hi, can I book tomorrow?')).toBe('en');
        expect(detectLocale('Здравствуйте, можно завтра?')).toBe('ru');
        expect(detectLocale('#k-abc234')).toBeNull();
        expect(detectLocale('15:00')).toBeNull();
    });

    test('Kyrgyz typed on a Russian keyboard is Kyrgyz (the first real WhatsApp conversation, 15 Dec 2026)', () => {
        for (const text of ['Кыргызча жазсам болобу?', 'Кыргызча жооп берчи тушунбой жатам', 'Чач кыркууга жазылайын дегем', 'Саат канчада бош?']) {
            expect(detectLocale(text, 'ru')).toBe('ky');
        }
        for (const text of ['Я хочу на стрижку в понедельник', 'Есть ещё другой мастер?', 'Запишите меня на завтра']) {
            expect(detectLocale(text)).toBe('ru');
        }
    });

    test('the link message is read in its own language, whatever the name and the last language (15 Dec 2026)', () => {
        for (const locale of ['ru', 'ky', 'en'] as const) {
            for (const salon of ['Тестовый бизнес 2', 'Сулуу чач', 'Гүлзат', 'Beauty Room', 'Салон «У Анны»', 'Я и ты']) {
                const text = whatsAppAssistantText(locale, 'server.whatsAppAssistant.prefill', { salon, code: 'abc234' });
                for (const previous of [null, 'ru', 'ky', 'en'] as const) expect([text, previous, detectLocale(text, previous)]).toEqual([text, previous, locale]);
            }
        }
    });

    test('an English message with a Cyrillic name is English; a Russian one with a Latin service name stays Russian', () => {
        expect(detectLocale('Can I book a haircut with Адахан?', 'ky')).toBe('en');
        expect(detectLocale('Запишите на LIVE TEST Service', 'en')).toBe('ru');
        expect(detectLocale('Стрижка fade', 'ru')).toBe('ru');
    });

    test('a Kyrgyz conversation stays Kyrgyz on a name and leaves it on Russian words', () => {
        expect(detectLocale('Адахан', 'ky')).toBe('ky');
        expect(detectLocale('Адахан', 'ru')).toBe('ru');
        expect(detectLocale('Можно завтра?', 'ky')).toBe('ru');
        expect(detectLocale('Орусча жаз', 'ky')).toBe('ru');
        expect(detectLocale('9:00', 'ky')).toBeNull();
    });

    test('surely Kyrgyz: only then the model is told the language of its answer (B-112)', () => {
        for (const text of [
            // The thirteen questions of 29 December 2026; the first one was answered in Russian.
            'Рахмат! Мени жаздыңызбы?', 'Саламатсызбы! Эртең түштө маникюрга келсем болобу?', 'Биринчисине жазып коюңуз',
            'эртен тушто чач алдырсам болобу', 'Канча турат, канча убакыт алат?', 'Жекшембиде кашымды боёткум келет, бош убакыт барбы?',
            'Эртең саат 13:00гө маникюрга жазып коюңузчу', 'Пятница күнү бош убакыт барбы?', 'Кыргызча жазсам болобу?',
        ]) expect([text, surelyKyrgyz(['Здравствуйте', text])]).toEqual([text, true]);
        for (const text of [
            // Russian with the Kyrgyz words that everybody here uses, and names in Kyrgyz letters.
            'Салам, можно завтра?', 'Рахмат, а можно на 15:00?', 'Салам, рахмат за стрижку', 'Саламатсызбы, хочу записаться',
            'Гүлнара', 'Гүлнара Өмүрбекова', 'Запишите меня к Жүзүмкан', 'Мырзабүбү, завтра',
            // Too little to be sure: the model goes by the conversation.
            'Ооба', 'Рахмат!', 'Канча?', '15:00', '', 'Could you book me?', 'Мне болот, запишите на завтра',
        ]) expect([text, surelyKyrgyz([text])]).toEqual([text, false]);
        expect(surelyKyrgyz([])).toBe(false);
    });

    test('a wish about the language of the answers outweighs the language of the messages', () => {
        const kyrgyz = 'Эртең саат канчада бош?';
        expect(surelyKyrgyz([kyrgyz])).toBe(true);
        for (const wish of ['Орусча жооп бериңизчи', 'Отвечайте по-русски, пожалуйста', 'Можно на русском?', 'Англисче жазыңыз', 'Please answer in English']) {
            expect([wish, surelyKyrgyz([wish]), surelyKyrgyz([wish, kyrgyz])]).toEqual([wish, false, false]);
        }
    });

    test('WhatsApp formatting: single-asterisk bold, no headings, clipped on a word', () => {
        expect(toWhatsAppText('## Цены\n**Стрижка** — 800 сом', 4096)).toBe('Цены\n*Стрижка* — 800 сом');
        const long = toWhatsAppText('слово '.repeat(1000), 100);
        expect(long.length).toBeLessThanOrEqual(100);
        expect(long.endsWith('…')).toBe(true);
    });

    test('a WhatsApp profile name as a booking name: printable letters only', () => {
        expect(guestNameOf('  Айгерим 🌸 ')).toBe('Айгерим');
        expect(guestNameOf('🌸🌸')).toBeNull();
        expect(guestNameOf(null)).toBeNull();
        expect(guestNameOf('A'.repeat(100))).toHaveLength(60);
    });
});

describe('numbers in our tables and logs', () => {
    test('the phone key is an HMAC keyed by its own secret (32+ characters, not the Meta app secret): stable, not the number', () => {
        const hash = whatsAppPhoneHash('+996555000111');
        expect(hash).toMatch(/^[0-9a-f]{64}$/);
        expect(whatsAppPhoneHash('+996555000111')).toBe(hash);
        expect(hash).not.toContain('996555000111');
        process.env.WHATSAPP_APP_SECRET = 'another-meta-secret';
        expect(whatsAppPhoneHash('+996555000111')).toBe(hash);
        process.env.WHATSAPP_ASSISTANT_HASH_SECRET = 'another-hash-secret-not-real-0123456789';
        expect(whatsAppPhoneHash('+996555000111')).not.toBe(hash);
        process.env.WHATSAPP_ASSISTANT_HASH_SECRET = 'too-short';
        expect(whatsAppPhoneHash('+996555000111')).toBeNull();
        delete process.env.WHATSAPP_ASSISTANT_HASH_SECRET;
        expect(whatsAppPhoneHash('+996555000111')).toBeNull();
        expect(maskWhatsAppPhone('+996555000111')).toBe('+996***11');
    });

    test('the deployment names what is missing (names only)', () => {
        expect(whatsAppAssistantDeployment()).toEqual({ ready: true, missing: [] });
        delete process.env.WHATSAPP_ASSISTANT_ENABLED;
        delete process.env.WHATSAPP_ASSISTANT_NUMBER;
        delete process.env.WHATSAPP_ASSISTANT_HASH_SECRET;
        expect(whatsAppAssistantDeployment()).toEqual({ ready: false, missing: ['WHATSAPP_ASSISTANT_ENABLED', 'WHATSAPP_ASSISTANT_NUMBER', 'WHATSAPP_ASSISTANT_HASH_SECRET'] });
    });
});

describe('parseAssistantInbound', () => {
    const receiver = '1234567890';
    const body = (messages: unknown[], contacts: unknown[] = []) => ({
        object: 'whatsapp_business_account',
        entry: [{ changes: [{ value: { metadata: { phone_number_id: receiver }, contacts, messages } }] }],
    });
    const message = (overrides: Record<string, unknown>) => ({ id: 'wamid.1', from: '996555000111', timestamp: '1765778400', type: 'text', text: { body: 'Привет' }, ...overrides });

    test('a code starts, free text and START only continue, an exact inbox command is marked command, media is not sent', () => {
        const parsed = parseAssistantInbound(body([
            message({}),
            message({ id: 'wamid.2', text: { body: 'отмена 2' } }),
            message({ id: 'wamid.3', type: 'image', text: undefined, image: { id: 'm' } }),
            message({ id: 'wamid.4', text: { body: 'Запись в «Салон» #k-ABC234' } }),
            message({ id: 'wamid.5', text: { body: 'Старт' } }),
            message({ id: 'wamid.6', text: { body: 'подтвердить 1' } }),
            message({ id: 'wamid.7', text: { body: 'Да' } }),
            message({ id: 'wamid.8', text: { body: 'отмена' } }),
            message({ id: 'wamid.9', text: { body: 'ok' } }),
            message({ id: 'wamid.10', text: { body: 'мои записи' } }),
            message({ id: 'wamid.11', text: { body: 'помощь' } }),
        ], [{ wa_id: '996555000111', profile: { name: 'Айгерим' } }]), receiver);
        expect(parsed.map((m) => [m.message_id, m.kind, m.route, m.code])).toEqual([
            ['wamid.1', 'text', 'conversation', null], ['wamid.2', 'text', 'command', null], ['wamid.4', 'text', 'code', 'abc234'],
            ['wamid.5', 'text', 'start', null], ['wamid.6', 'text', 'command', null],
            // A bare confirm/cancel word: «reply» (the database takes it only inside a live conversation).
            ['wamid.7', 'text', 'reply', null], ['wamid.8', 'text', 'reply', null], ['wamid.9', 'text', 'reply', null],
            ['wamid.10', 'text', 'command', null], ['wamid.11', 'text', 'command', null],
        ]);
        expect(parsed[0]).toMatchObject({ sender: '+996555000111', profile_name: 'Айгерим', provider_timestamp: '2025-12-15T06:00:00.000Z' });
        expect(parsed[0].phone_hash).toBe(whatsAppPhoneHash('+996555000111'));
        expect(JSON.stringify(parsed.map((m) => m.phone_hash))).not.toContain('996555000111');
    });

    test('our reply buttons are the assistant\'s; someone else\'s button stays with the inbox', () => {
        const parsed = parseAssistantInbound(body([
            message({ type: 'interactive', text: undefined, interactive: { type: 'button_reply', button_reply: { id: 'wa1:c:00000000-0000-4000-8000-0000000000f1', title: 'Записаться' } } }),
            message({ id: 'wamid.2', type: 'interactive', text: undefined, interactive: { type: 'button_reply', button_reply: { id: 'other-app', title: 'x' } } }),
        ]), receiver);
        expect(parsed.map((m) => [m.kind, m.route, m.button_id])).toEqual([
            ['button', 'button', 'wa1:c:00000000-0000-4000-8000-0000000000f1'],
        ]);
    });

    test('another receiver, malformed senders and no secret are skipped', () => {
        expect(parseAssistantInbound(body([message({})]), '999')).toEqual([]);
        expect(parseAssistantInbound(body([message({ from: 'abc' })]), receiver)).toEqual([]);
        delete process.env.WHATSAPP_ASSISTANT_HASH_SECRET;
        expect(parseAssistantInbound(body([message({})]), receiver)).toEqual([]);
    });
});
