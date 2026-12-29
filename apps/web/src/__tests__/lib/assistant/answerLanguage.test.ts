import { answerLanguageLine } from '@/lib/assistant/answerLanguage';
import { assistantContextMessage } from '@/lib/assistant/assistantPrompt';
import { clientAssistantContextMessage } from '@/lib/assistant/clientAssistantPrompt';

describe('answer language of the assistants', () => {
    test('follows the message, with the locale only as the fallback', () => {
        const line = answerLanguageLine('ru');
        expect(line).toContain('на языке последнего сообщения');
        expect(line).toContain('без ң, ө, ү');
        expect(line).toContain('в начале разговора — русский');
        expect(answerLanguageLine('ky')).toContain('в начале разговора — кыргызский');
    });

    test('the owner assistant and the client chat both use it', () => {
        const base = { today: '2026-12-15', tz: 'Asia/Bishkek', locale: 'ru' as const };
        expect(assistantContextMessage({ ...base, businessName: 'A' })).toContain(answerLanguageLine('ru'));
        expect(clientAssistantContextMessage({ ...base, salonName: 'A' })).toContain(answerLanguageLine('ru'));
        // A booking named in the history may be cancelled by now.
        expect(clientAssistantContextMessage({ ...base, salonName: 'A' })).toMatch(/Never say that the client has a booking unless my_bookings/);
    });

    test('a message that is surely Kyrgyz: the client chat is told the language, not the rule (B-112)', () => {
        const context = (...texts: string[]) => clientAssistantContextMessage({
            today: '2026-12-29', tz: 'Asia/Bishkek', salonName: 'A', locale: 'ru',
            conversation: texts.map((content, i) => ({ role: (texts.length - i) % 2 ? 'user' : 'assistant', content })),
        });
        const kyrgyz = answerLanguageLine('ru', true);
        expect(kyrgyz).toContain('Write the whole answer in Kyrgyz');
        expect(context('Биринчисине жазып коюңуз', 'Карточка даяр', 'Рахмат! Мени жаздыңызбы?')).toContain(kyrgyz);
        expect(context('Биринчисине жазып коюңуз', 'Карточка даяр', 'Спасибо, а на завтра можно?')).toContain(answerLanguageLine('ru'));
        // What the assistant wrote says nothing about the client.
        expect(context('Маникюр', 'Кайсы убакыт ыңгайлуу, качан келсеңиз болот?', '15:00')).toContain(answerLanguageLine('ru'));
        expect(clientAssistantContextMessage({ today: '2026-12-29', tz: 'Asia/Bishkek', salonName: 'A', locale: 'ky' })).toContain(answerLanguageLine('ky'));
    });

    test('the button of the booking card: a guest has another one, a messenger names its own', () => {
        const told = (locale: 'ru' | 'ky' | 'en', guest?: boolean) =>
            /button on the booking card reads («[^»]+»)/.exec(clientAssistantContextMessage({ today: '2026-12-29', tz: 'Asia/Bishkek', salonName: 'A', locale, guest }))?.[1];
        expect([told('ru', true), told('ky', true), told('en', true)]).toEqual(['«Войти и записаться»', '«Кирип, жазылуу»', '«Sign in and book»']);
        expect(told('ky', false)).toBe('«Жазылуу»');
        expect(told('ky')).toBeUndefined();
    });
});
