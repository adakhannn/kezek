/** @jest-environment jsdom */
/**
 * W6 (direction C §5.9–§5.12): «Лучшие мастера», promotions, 404 and the route error screen.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';

import { en } from '@/app/_components/i18n/dictionaries/en';
import { ky } from '@/app/_components/i18n/dictionaries/ky';
import { ru } from '@/app/_components/i18n/dictionaries/ru';

const words = ru as unknown as Record<string, string>;
let locale: 'ru' | 'ky' | 'en' = 'ru';
const dictionaries: Record<string, Record<string, string>> = { ky: ky as unknown as Record<string, string>, en: en as unknown as Record<string, string> };
function translate(key: string, fallback?: string): string {
    const dict = locale === 'ru' ? words : dictionaries[locale];
    return dict?.[key] ?? fallback ?? key;
}

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ t: translate, locale }),
}));
jest.mock('@/app/_components/i18n/server', () => ({
    getServerLocale: async () => locale,
    getT: (requested?: string) => (requested ? translate : Promise.resolve(translate)),
}));
jest.mock('next/link', () => ({
    __esModule: true,
    useLinkStatus: () => ({ pending: false }),
    default: ({ href, children, ...props }: { href: string; children: ReactNode }) => <a href={href} {...props}>{children}</a>,
}));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: () => ({}) }));
jest.mock('@/lib/supabaseProxyClient', () => ({ displayAvatarUrl: (url: string) => url }));
const mockOpenCities = jest.fn(async (): Promise<string[]> => ['osh']);
jest.mock('@/lib/rankings/rankingsOpen', () => ({ readOpenRankingCities: () => mockOpenCities() }));
const mockNotFound = jest.fn(() => { throw new Error('NEXT_NOT_FOUND'); });
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }), notFound: () => mockNotFound() }));
jest.mock('@/lib/rankings/rankingsReadService', () => ({
    readRankingPeriods: jest.fn(async () => ({
        ok: true,
        data: {
            periods: [{ period_kind: 'month', period_start: '2026-11-01', computed_at: '2026-12-01T00:00:00Z', groups: [{ city: 'osh', specialty: 'hair', participants: 12, reviews_count: 90, published: true }] }],
            cities: ['osh'],
            specialties: ['hair'],
        },
    })),
    readRankingTop: jest.fn(async () => ({
        ok: true,
        data: {
            period_kind: 'month', period_start: '2026-11-01', city: 'osh', specialty: 'hair', status: 'published', participants: 12,
            items: [{
                place: 1, staff_id: 'staff-1', full_name: 'Айгуль Мастер', avatar_url: null, branch_id: 'branch-1',
                business: { slug: 'salon-one', name: 'Салон Один' }, score: 4.86, reviews_count: 21, returning_share: null,
            }],
        },
    })),
}));

afterEach(() => {
    locale = 'ru';
});

describe('«Лучшие мастера» (§5.9)', () => {
    it('one surface row per master: place in ink3, «★ 4.9 · 21 отзыв», outline «Записаться» to the salon page with the master', async () => {
        const { default: TopMastersPage } = await import('@/app/top/page');
        render(await TopMastersPage({ searchParams: Promise.resolve({}) }));
        const row = screen.getByTestId('top-item');
        expect(row.tagName).toBe('LI');
        expect(row.className).toContain('rounded-[var(--radius-card)]');
        expect(row.className).toContain('bg-[var(--surface-card)]');
        expect(row.className).not.toMatch(/border|shadow/);
        expect(within(row).getByText('1').className).toContain('text-[var(--text-muted)]');
        expect(within(row).getByText('★ 4.9').className).toContain('text-[var(--text-primary)]');
        expect(row.textContent).toContain('21 отзыв');
        const book = within(row).getByRole('link', { name: 'Записаться' });
        expect(book.getAttribute('href')).toBe('/b/salon-one?branch=branch-1&staff=staff-1');
        expect(book.className).toContain('shadow-[inset_0_0_0_1px_var(--border-default)]');
        expect(book.className).not.toContain('bg-[var(--ink-fill)]');
        // Only open cities are offered in the city filter (audit P2).
        expect(Array.from(screen.getByTestId('top-city').querySelectorAll('option')).map((option) => option.getAttribute('value'))).toEqual(['osh']);
    });

    it('audit P2: 404 with no open city, and for a city that is not open', async () => {
        const { default: TopMastersPage } = await import('@/app/top/page');
        mockOpenCities.mockResolvedValueOnce([]);
        await expect(TopMastersPage({ searchParams: Promise.resolve({}) })).rejects.toThrow('NEXT_NOT_FOUND');
        await expect(TopMastersPage({ searchParams: Promise.resolve({ city: 'bishkek' }) })).rejects.toThrow('NEXT_NOT_FOUND');
        await expect(TopMastersPage({ searchParams: Promise.resolve({ city: 'nowhere' }) })).rejects.toThrow('NEXT_NOT_FOUND');
    });
});

describe('Promotions (§5.10)', () => {
    const data = {
        biz: { id: 'biz', slug: 'salon-one', name: 'Салон Один', address: '', phones: [], review_avg: 4.8, review_count: 12 },
        branches: [{ id: 'b1', name: 'Центр', review_avg: null, review_count: 0 }],
        promotions: [{
            id: 'p1', branch_id: 'b1', promotion_type: 'first_visit_discount', title_ru: 'Новым клиентам',
            params: { discount_percent: 20 }, valid_to: '2026-12-31', description_ru: 'Для новых клиентов',
        }],
    };

    it('cards radius 12 with the tag icon on promo-soft, benefit in promo, «Выбрать услуги» → the salon services', async () => {
        const { default: PromotionsPageClient } = await import('@/app/b/[slug]/promotions/PromotionsPageClient');
        render(<PromotionsPageClient data={data} />);
        const card = screen.getByTestId('promotion-card');
        expect(card.className).toContain('rounded-[var(--radius-card)]');
        expect(card.className).toContain('p-3');
        expect(card.className).not.toMatch(/border|shadow/);
        expect(within(card).getByTestId('promotion-tag-icon').className).toContain('bg-[var(--promo-bg)]');
        // R9: the benefit line is the same condition text as the booking step and the app.
        expect(within(card).getByText('Скидка 20% на первый визит').className).toContain('text-[var(--promo-fg)]');
        expect(within(card).getByRole('heading', { name: 'Новым клиентам' }).className).toContain('kz-type-headline');
        const actions = screen.getAllByRole('link', { name: 'Выбрать услуги' });
        expect(actions.length).toBeGreaterThan(0);
        for (const action of actions) expect(action.getAttribute('href')).toBe('/b/salon-one#services');
        expect(screen.queryByRole('link', { name: 'Записаться' })).toBeNull();
    });

    it.each([
        ['ky', 'Кызматтарды тандоо'],
        ['en', 'Choose services'],
    ] as const)('the empty state offers «Выбрать услуги» in %s', async (lang, label) => {
        locale = lang;
        const { default: PromotionsPageClient } = await import('@/app/b/[slug]/promotions/PromotionsPageClient');
        render(<PromotionsPageClient data={{ ...data, promotions: [] }} />);
        expect(screen.getByRole('link', { name: label }).getAttribute('href')).toBe('/b/salon-one#services');
    });
});

describe('404 and the route error screen (§5.12)', () => {
    it.each([
        ['ru', 'Такой страницы нет', 'Возможно, ссылка устарела.', 'На главную', 'Мои записи'],
        ['ky', 'Мындай бет жок', 'Шилтеме эскирип калышы мүмкүн.', null, null],
        ['en', "This page doesn't exist", 'The link may be out of date.', null, null],
    ] as const)('404 in %s: title, one line, ink home and outline «Мои записи»', async (lang, title, line, home, bookings) => {
        locale = lang;
        const { default: NotFound } = await import('@/app/not-found');
        render(await NotFound());
        expect(screen.getByRole('heading', { name: title }).className).toContain('kz-type-title');
        expect(screen.getByText(line)).toBeTruthy();
        const links = screen.getAllByRole('link');
        expect(links.map((link) => link.getAttribute('href'))).toEqual(['/', '/cabinet']);
        expect(links[0].className).toContain('bg-[var(--ink-fill)]');
        expect(links[1].className).toContain('shadow-[inset_0_0_0_1px_var(--border-default)]');
        if (home && bookings) {
            expect(links[0].textContent).toBe(home);
            expect(links[1].textContent).toBe(bookings);
        }
    });

    it('the route error screen: no raw error text, ink «Повторить» and outline «На главную»', async () => {
        const { ErrorDisplay } = await import('@/components/ErrorDisplay');
        const onRetry = jest.fn();
        render(<ErrorDisplay error={new Error('relation "secret_table" does not exist')} onRetry={onRetry} />);
        expect(screen.getByRole('heading', { name: 'Что-то пошло не так' })).toBeTruthy();
        expect(document.body.textContent).not.toContain('secret_table');
        const retry = screen.getByRole('button', { name: 'Повторить' });
        expect(retry.className).toContain('bg-[var(--ink-fill)]');
        fireEvent.click(retry);
        expect(onRetry).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('link', { name: 'На главную' }).className).toContain('shadow-[inset_0_0_0_1px_var(--border-default)]');
        expect(screen.getByTestId('route-error').innerHTML).not.toMatch(/indigo|gray-|shadow-lg|rounded-2xl/);
    });
});
