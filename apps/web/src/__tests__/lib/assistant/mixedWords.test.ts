import { repairMixedWords } from '@/lib/assistant/mixedWords';

describe('a word in two alphabets (B-110)', () => {
    test.each([
        // The answer that started it, 29 December 2026.
        ['Карточкадагы баскычты basканга чейин', 'Карточкадагы баскычты басканга чейин'],
        ['Эртең jazылыңыз', 'Эртең жазылыңыз'],
        ['chачты кыркуу', 'чачты кыркуу'],
        ['üчүнчү', 'үчүнчү'],
        // Every Latin letter has a Cyrillic twin: by look, not by sound.
        ['cалам, pахмат, yч', 'салам, рахмат, уч'],
        ['**basканга**, basканга.', '**басканга**, басканга.'],
    ])('%s', (text, repaired) => {
        expect(repairMixedWords(text)).toBe(repaired);
    });

    test.each([
        'Kelchiге кириңиз, WhatsAppка жазыңыз, SMSти күтүңүз',
        'emailге жөнөтөбүз, wifiга туташыңыз, Wi-Fiга, qrды көрсөтүңүз',
        'https://kelchi.kg/b/primer баракчасы, gel-лак, +996 500 574 029',
        'Стрижка стоит 700 сом. The haircut takes 60 minutes. Чач кыркуу 700 сом.',
        '',
    ])('left alone: %s', (text) => {
        expect(repairMixedWords(text)).toBe(text);
    });
});
