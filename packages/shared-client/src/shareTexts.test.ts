import { SHARE_TEXTS, shareSayings, shareText } from './shareTexts';

const LINK = 'https://kelchi.kg/b/primer?staff=0000$&a1';
const LOCALES = ['ru', 'ky'] as const;
const VOICES = ['business', 'master'] as const;

describe('ready texts for clients', () => {
    test('the messages carry the link once, on its own line', () => {
        for (const locale of LOCALES) for (const voice of VOICES) for (const id of ['answer', 'greeting'] as const) {
            expect(shareText(id, voice, locale, LINK).split('\n').filter((line) => line === LINK)).toHaveLength(1);
        }
    });

    test('the profile and the story have no link inside: Instagram does not make it pressable there', () => {
        for (const locale of LOCALES) for (const voice of VOICES) for (const id of ['profile', 'story'] as const) {
            const text = shareText(id, voice, locale, LINK);
            expect(text).not.toMatch(/[{}\n]|http/);
        }
    });

    test('the description fits into an Instagram profile', () => {
        for (const locale of LOCALES) for (const voice of VOICES) expect(shareText('profile', voice, locale, LINK).length).toBeLessThanOrEqual(150);
    });

    test('a business and a master speak differently, in both languages', () => {
        const all = LOCALES.flatMap((locale) => VOICES.flatMap((voice) => SHARE_TEXTS.map((id) => shareText(id, voice, locale, LINK))));
        expect(new Set(all).size).toBe(all.length);
        expect(shareSayings('ru')).toHaveLength(shareSayings('ky').length);
    });
});
