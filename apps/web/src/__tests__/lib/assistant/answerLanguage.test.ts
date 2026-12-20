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
});
