/** W-001: the tint is already in the server HTML, so a returning client sees no flash of another look. */
import { renderToStaticMarkup } from 'react-dom/server';

import { HomeView } from '@/app/_components/home/HomeView';
import { ru } from '@/app/_components/i18n/dictionaries';

jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: jest.fn(), push: jest.fn(), refresh: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const t = (key: string, fallback?: string) => (ru as Record<string, string>)[key] ?? fallback ?? key;
    return { useLanguage: () => ({ locale: 'ru', t }) };
});

function home(audience: 'women' | 'men' | null, audienceAsked = true) {
    return (
        <HomeView
            salons={[]}
            catalogFailed={false}
            tiles={[]}
            specialty={null}
            q=""
            dayParam={null}
            audience={audience}
            signedIn={false}
            audienceAsked={audienceAsked}
            page={1}
            pages={1}
        />
    );
}

test.each(['women', 'men'] as const)('%s: the header and the dropdown arrive tinted', (side) => {
    expect(renderToStaticMarkup(home(side)).match(/data-audience-tint="(women|men)"/g)).toEqual([
        `data-audience-tint="${side}"`,
        `data-audience-tint="${side}"`,
    ]);
});

test('no side: nothing is tinted', () => {
    expect(renderToStaticMarkup(home(null))).not.toContain('data-audience-tint');
});
