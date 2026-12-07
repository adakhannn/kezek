/** @jest-environment jsdom */

import { render, screen, within } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import BusinessInfo, { branchRouteHref } from '@/app/b/[slug]/BusinessInfo';

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ prefetchQuery: jest.fn() }) }));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { from: jest.fn() } }));
jest.mock('@/components/business/PublicContactActions', () => ({ PublicContactActions: () => null }));

const fixture = {
    biz: { id: 'biz-1', slug: 'fixture-business', name: 'Fixture business', address: '', phones: [], rating_score: null },
    branches: [{ id: 'branch-1', name: 'Fixture branch', address: 'Fixture address', rating_score: null,
        directory_links: { google_maps: 'https://example.test/google', yandex_maps: 'https://example.test/yandex' } }],
    services: [{ id: 'service-1', branch_id: 'branch-1', name_ru: 'Fixture RU', name_ky: 'Fixture KY', name_en: 'Fixture EN', duration_min: 30, price_from: 150, price_to: 275 }],
    staff: [{ id: 'staff-1', branch_id: 'branch-1', full_name: 'Fixture staff', rating_score: null }],
};

const dictionaries = { ru, ky, en };
function setLanguage(locale: keyof typeof dictionaries) {
    const dictionary = dictionaries[locale];
    const t = jest.fn((key: string, fallback?: string) => dictionary[key] ?? fallback ?? key);
    (useLanguage as jest.Mock).mockReturnValue({ locale, t });
    return t;
}

describe('BusinessInfo salon storefront', () => {
    it.each(['ru', 'ky', 'en'] as const)('does not invite booking without active branches in %s', locale => {
        setLanguage(locale);
        const dictionary = dictionaries[locale];
        const { container } = render(<BusinessInfo data={{ ...fixture, branches: [], services: [], staff: [] }} />);
        expect(screen.queryByRole('link', { name: dictionary['business.info.bookButton'], exact: true })).toBeNull();
        expect(container.querySelectorAll('a[href*="/booking"]')).toHaveLength(0);
        expect(screen.getByRole('status').textContent).toBe(dictionary['booking.empty.noBranches']);
        expect(screen.getByRole('heading', { level: 1, name: fixture.biz.name })).toBeTruthy();
    });

    it('restores booking actions when active branches become available', () => {
        setLanguage('ru');
        const view = render(<BusinessInfo data={{ ...fixture, branches: [], services: [], staff: [] }} />);
        expect(screen.queryByRole('link', { name: 'Записаться', exact: true })).toBeNull();
        view.rerender(<BusinessInfo data={fixture} />);
        // One primary action: the desktop side card and the phone sticky bar (one of them is hidden by CSS).
        const bookLinks = screen.getAllByRole('link', { name: 'Записаться', exact: true });
        expect(bookLinks).toHaveLength(2);
        bookLinks.forEach(link => expect(link.getAttribute('href')).toBe('/b/fixture-business/booking'));
        expect(screen.queryByText(ru['booking.empty.noBranches'])).toBeNull();
    });

    it.each([
        ['ru', 'Записаться: Fixture RU', '30 мин'],
        ['ky', 'Жазылуу: Fixture KY', '30 мүн'],
        ['en', 'Book: Fixture EN', '30 min'],
    ] as const)('links each service row straight into booking with branch and service in %s', (locale, label, minutes) => {
        setLanguage(locale);
        render(<BusinessInfo data={fixture} />);
        const row = screen.getByRole('link', { name: new RegExp(`^${label}`) });
        expect(row.getAttribute('href')).toBe('/b/fixture-business/booking?branch=branch-1&service=service-1');
        expect(row.textContent).toContain(minutes);
    });

    it('groups one service offered in several branches into one row with a branch count', () => {
        setLanguage('ru');
        const data = {
            ...fixture,
            branches: [fixture.branches[0], { ...fixture.branches[0], id: 'branch-2', name: 'Second branch' }],
            services: [fixture.services[0], { ...fixture.services[0], id: 'service-2', branch_id: 'branch-2' }],
        };
        render(<BusinessInfo data={data} />);
        const rows = within(screen.getByTestId('services-section')).getAllByRole('link');
        expect(rows).toHaveLength(1);
        expect(rows[0].getAttribute('href')).toBe('/b/fixture-business/booking');
        expect(rows[0].textContent).toContain('в 2 филиалах');
        expect(screen.getByText('2 филиала')).toBeTruthy();
    });

    it.each([
        ['ru', 1, '1 филиал'], ['ru', 2, '2 филиала'], ['ru', 5, '5 филиалов'], ['ru', 21, '21 филиал'],
        ['ky', 2, '2 филиал'], ['en', 2, '2 branches'],
    ] as const)('uses the right branch count form for %s/%i', (locale, count, expected) => {
        setLanguage(locale);
        const data = {
            ...fixture,
            branches: Array.from({ length: count }, (_, i) => ({ ...fixture.branches[0], id: `branch-${i}` })),
        };
        render(<BusinessInfo data={data} />);
        if (count === 1) {
            expect(screen.getByText('Fixture address', { selector: 'h1 ~ p' })).toBeTruthy();
        } else {
            expect(screen.getByText(expected, { exact: true })).toBeTruthy();
        }
    });

    it.each([
        ['en', 'Branches', 'Services', 'Masters', 'Book now', 'Book with Fixture staff', 'Directions: Fixture branch'],
        ['ky', 'Филиалдар', 'Кызматтар', 'Чеберлер', 'Жазылуу', 'Fixture staff чеберге жазылуу', 'Маршрут: Fixture branch'],
    ] as const)('renders translated headings and actions in %s without changing user data or destinations', (locale, branches, services, masters, book, master, route) => {
        setLanguage(locale);
        render(<BusinessInfo data={fixture} />);
        for (const title of [branches, services, masters]) expect(screen.getByRole('heading', { name: title, exact: true })).toBeTruthy();
        screen.getAllByRole('link', { name: book, exact: true }).forEach(link => expect(link.getAttribute('href')).toBe('/b/fixture-business/booking'));
        expect(screen.getByRole('link', { name: master }).getAttribute('href')).toBe('/b/fixture-business/booking?branch=branch-1&staff=staff-1');
        expect(screen.getByRole('link', { name: route }).getAttribute('href')).toBe('https://example.test/google');
        expect(screen.getByRole('heading', { level: 1, name: 'Fixture business' })).toBeTruthy();
    });

    it.each(['ru', 'ky', 'en'] as const)('provides dictionary entries for every product label in %s', locale => {
        const t = setLanguage(locale);
        render(<BusinessInfo data={fixture} />);
        const productKeys = t.mock.calls.map(([key]) => key).filter(key => /^business\.(page|info)\./.test(key));
        expect(productKeys.length).toBeGreaterThan(5);
        for (const key of productKeys) expect(dictionaries[locale][key]).toEqual(expect.any(String));
    });

    it.each(['ru', 'ky', 'en'] as const)('shows client copy only: no metric tiles, empty ratings or zero promotions in %s', locale => {
        setLanguage(locale);
        const { container } = render(<BusinessInfo data={fixture} />);
        const text = container.textContent ?? '';
        for (const note of ['booking flow', 'Почему можно идти дальше', 'Страница заранее показывает', 'Недостаточно данных', 'Нет рейтинга']) {
            expect(text).not.toContain(note);
        }
        expect(screen.queryByTestId('business-metrics')).toBeNull();
        expect(screen.queryByTestId('promotions-section')).toBeNull();
        expect(screen.queryByTestId('review-rating')).toBeNull();
        expect(screen.getByText(dictionaries[locale]['business.page.newSalon'])).toBeTruthy();
    });

    it('shows promotions and the review rating when the business has them', () => {
        setLanguage('ru');
        render(<BusinessInfo data={{
            ...fixture,
            biz: { ...fixture.biz, review_avg: 4.52, review_count: 12 },
            promotions: [{ id: 'promo-1', branch_id: 'branch-1', promotion_type: 'birthday_discount', title_ru: null, params: { discount_percent: 10 } }],
        }} />);
        const promotions = screen.getByTestId('promotions-section');
        expect(promotions.textContent).toContain('Скидка 10%');
        expect(within(promotions).getByRole('link', { name: 'Все акции' }).getAttribute('href')).toBe('/b/fixture-business/promotions');
        const rating = screen.getByTestId('review-rating').textContent ?? '';
        expect(rating).toContain('4.5');
        expect(rating).toContain('12 отзывов');
    });

    it('updates public product copy when the active language changes', () => {
        setLanguage('ru');
        const view = render(<BusinessInfo data={fixture} />);
        expect(screen.getByRole('heading', { name: 'Услуги', exact: true })).toBeTruthy();
        setLanguage('en'); view.rerender(<BusinessInfo data={fixture} />);
        expect(screen.getByRole('heading', { name: 'Services', exact: true })).toBeTruthy();
        expect(screen.queryByRole('heading', { name: 'Услуги', exact: true })).toBeNull();
        setLanguage('ky'); view.rerender(<BusinessInfo data={fixture} />);
        expect(screen.getByRole('heading', { name: 'Кызматтар', exact: true })).toBeTruthy();
    });
});

describe('branchRouteHref', () => {
    it('prefers the salon directory link and falls back to a map search', () => {
        expect(branchRouteHref({ name: 'B', address: 'Addr', directory_links: { two_gis: 'https://2gis.test/x', google_maps: 'https://g.test' } } as never)).toBe('https://2gis.test/x');
        expect(branchRouteHref({ name: 'B', address: 'Osh, Lenina 1', directory_links: null } as never)).toContain(encodeURIComponent('Osh, Lenina 1'));
    });
});
