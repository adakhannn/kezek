/** @jest-environment jsdom */
/** The texts of the work cabinets are added to the client ones only inside their layouts (FE-06). */
import { act, render, screen } from '@testing-library/react';

import { ExtraTextsProvider, LanguageProvider, useLanguage } from '@/app/_components/i18n/LanguageProvider';

let resolveEnglish: ((dictionary: Record<string, string>) => void) | null = null;
jest.mock('@/app/_components/i18n/dictionaryLoader', () => ({
    // Production state: the browser holds the client part of Russian only.
    russianDictionary: { 'common.error': 'Ошибка' },
    loadedDictionary: () => undefined,
    loadDictionary: () => new Promise((resolve) => { resolveEnglish = resolve; }),
}));

const work = { 'staff.title': 'Сотрудники', 'staff.onlyRussian': 'Только по-русски' };

function Texts() {
    const { t, setLocale } = useLanguage();
    const text = (key: string, fallback?: string) => t(key as never, fallback);
    return (
        <>
            <p>{[text('common.error'), text('staff.title'), text('staff.onlyRussian'), text('no.key', 'запас'), text('no.key')].join(' | ')}</p>
            <button onClick={() => setLocale('en')}>en</button>
        </>
    );
}
const shown = () => document.querySelector('p')?.textContent;

beforeEach(() => {
    window.localStorage.clear();
    document.cookie = 'kezek_lang=; path=/; max-age=0';
});

test('Russian: work texts from the cabinet, client ones from the page, then the fallback and the key', () => {
    render(<LanguageProvider initialLocale="ru"><ExtraTextsProvider russian={work} locale="ru"><Texts /></ExtraTextsProvider></LanguageProvider>);
    window.localStorage.setItem('kezek_locale', 'ru');
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'kezek_locale' })); });
    expect(shown()).toBe('Ошибка | Сотрудники | Только по-русски | запас | no.key');
});

test('a Kyrgyz page uses its own part, and Russian where a text is missing', () => {
    window.localStorage.setItem('kezek_locale', 'ky');
    render(
        <LanguageProvider initialLocale="ky" initialDictionary={{ 'common.error': 'Ката' }}>
            <ExtraTextsProvider russian={work} locale="ky" dictionary={{ 'staff.title': 'Кызматкерлер' }}><Texts /></ExtraTextsProvider>
        </LanguageProvider>,
    );
    expect(shown()).toBe('Ката | Кызматкерлер | Только по-русски | запас | no.key');
});

test('after a switch the whole other dictionary answers for the cabinet too; Russian until it arrives', async () => {
    window.localStorage.setItem('kezek_locale', 'ru');
    render(<LanguageProvider initialLocale="ru"><ExtraTextsProvider russian={work} locale="ru"><Texts /></ExtraTextsProvider></LanguageProvider>);
    act(() => screen.getByText('en').click());
    expect(shown()).toBe('Ошибка | Сотрудники | Только по-русски | запас | no.key');
    await act(async () => resolveEnglish?.({ 'common.error': 'Error', 'staff.title': 'Staff' }));
    expect(shown()).toBe('Error | Staff | Только по-русски | запас | no.key');
});
