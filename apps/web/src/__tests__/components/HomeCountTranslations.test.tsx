/** @jest-environment jsdom */
import { render, screen, within } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { getServerLocale, getT } from '@/app/_components/i18n/server';
import Home from '@/app/page';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: jest.fn(), push: jest.fn(), refresh: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/app/_components/i18n/server', () => ({ getServerLocale: jest.fn(), getT: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock('@/lib/analyticsTrackEvent', () => ({ HomeViewTracker: () => null }));
jest.mock('@/lib/clientAudience', () => ({ resolveViewerAudience: async () => ({ audience: null, signedIn: false }) }));
jest.mock('@/lib/publicCategoryLabels', () => ({
    loadPublicCategoryLabels: jest.fn().mockResolvedValue({}),
    publicCategoryLabel: (_labels: unknown, value: string) => value,
}));

function responseQuery(data: unknown[], count?: number) {
    const result = Promise.resolve({ data, count, error: null });
    return ['select', 'eq', 'in', 'contains', 'or', 'range', 'order'].reduce(
        (query, method) => Object.assign(query, { [method]: () => query }), result,
    );
}

const dictionaries = { ru, en, ky };
const salon = { address: 'Кыргызстан, Ош, Толойконский айылный аймак, улица Алымбека датки, 212', categories: ['barber', 'nails', 'spa'], review_avg: null, review_count: 0 };

function setup(locale: 'ru' | 'en' | 'ky') {
    const dictionary = dictionaries[locale];
    const t = (key: string, fallback?: string) => dictionary[key as keyof typeof dictionary] ?? fallback ?? key;
    (getServerLocale as jest.Mock).mockResolvedValue(locale);
    (getT as jest.Mock).mockReturnValue(t);
    (useLanguage as jest.Mock).mockReturnValue({ locale, t });
    (createSupabaseServerClient as jest.Mock).mockResolvedValue({
        rpc: () => Promise.resolve({ data: ['two', 'five', 'one'], error: null }),
        from: (table: string) => {
            if (table === 'businesses') return responseQuery([
                { ...salon, id: 'two', slug: 'two', name: 'Two' },
                { ...salon, id: 'five', slug: 'five', name: 'Five' },
                { ...salon, id: 'one', slug: 'one', name: 'One' },
            ], 3);
            if (table === 'branches') return responseQuery([
                ...['a', 'b'].map((id) => ({ id: `two-${id}`, biz_id: 'two' })),
                ...['a', 'b', 'c', 'd', 'e'].map((id) => ({ id: `five-${id}`, biz_id: 'five' })),
                { id: 'one-a', biz_id: 'one' },
            ]);
            throw new Error(`Unexpected table: ${table}`);
        },
    });
    return dictionary;
}

describe.each([
    ['ru', '2 филиала', '5 филиалов'],
    ['en', '2 branches', '5 branches'],
    ['ky', '2 филиал', '5 филиал'],
] as const)('home salon cards in %s', (locale, two, five) => {
    it('show the branch count only above one, at most two categories and the short address', async () => {
        const dictionary = setup(locale);
        render(await Home({ searchParams: Promise.resolve({}) }));
        const [cardTwo, cardFive, cardOne] = screen.getAllByRole('article');
        expect(within(cardTwo).getByText(`barber · nails · ${two}`)).toBeTruthy();
        expect(within(cardFive).getByText(`barber · nails · ${five}`)).toBeTruthy();
        expect(within(cardOne).getByText('barber · nails')).toBeTruthy();
        expect(within(cardOne).getByText('улица Алымбека датки, 212')).toBeTruthy();
        expect(within(cardOne).getByText(dictionary['home.card.newSalon'])).toBeTruthy();
        // The list title carries no count without a filter; no «N вариантов» / «Найдено» counters.
        expect(screen.getByRole('heading', { name: dictionary['home.list.title'] })).toBeTruthy();
        expect(document.body.textContent).not.toContain(dictionary['home.results.count']);
    });

    it('show the count in the list title when filtered', async () => {
        const dictionary = setup(locale);
        render(await Home({ searchParams: Promise.resolve({ q: 'x' }) }));
        expect(screen.getByRole('heading', { name: dictionary['home.list.titleCount'].replace('{count}', '3') })).toBeTruthy();
    });
});
