/** @jest-environment jsdom */
import { render, screen, within } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { getServerLocale, getT } from '@/app/_components/i18n/server';
import Home from '@/app/page';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: jest.fn(), push: jest.fn() }) }));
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

it.each(['ru', 'en', 'ky'] as const)('offers booking only for a business with active branches in %s', async locale => {
    const dictionary = { ru, en, ky }[locale];
    const t = (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key;
    (getServerLocale as jest.Mock).mockResolvedValue(locale);
    (getT as jest.Mock).mockReturnValue(t);
    (useLanguage as jest.Mock).mockReturnValue({ locale, t });
    const business = { address: null, phones: [], contact_phone: null, categories: [], rating_score: null };
    (createSupabaseServerClient as jest.Mock).mockResolvedValue({ rpc: () => Promise.resolve({ data: ['empty', 'ready'], error: null }), from: (table: string) => {
        if (table === 'businesses') return responseQuery([
            { ...business, id: 'empty', slug: 'empty', name: 'No branches' },
            { ...business, id: 'ready', slug: 'ready', name: 'Active branch' },
        ], 2);
        if (table === 'branches') return responseQuery([{ id: 'branch-1', biz_id: 'ready' }]);
        if (table === 'branch_promotions') return responseQuery([]);
        throw new Error(`Unexpected table: ${table}`);
    } });
    render(await Home({ searchParams: Promise.resolve({}) }));
    const [empty, ready] = screen.getAllByRole('article');
    expect(within(empty).queryByRole('link', { name: dictionary['home.card.book'], exact: false })).toBeNull();
    expect(empty.querySelector('a[href="/b/empty/booking"]')).toBeNull();
    expect(within(empty).getByText(dictionary['booking.step1.noBranches'])).toBeTruthy();
    expect(empty.querySelector('a[href="/b/empty"]')).toBeTruthy();
    expect(ready.querySelector('a[href="/b/ready/booking"]')).toBeTruthy();
    expect(within(ready).getByRole('link', { name: dictionary['home.card.book'] }).getAttribute('href')).toBe('/b/ready/booking');
    // The card shows no phone and no «verified» badge (client design §4.1).
    expect(within(ready).queryByText(dictionary['home.card.badge'])).toBeNull();
});

it('lists only businesses a client can book and narrows the query on the server', async () => {
    const t = (key: string, fallback?: string) => ru[key as keyof typeof ru] ?? fallback ?? key;
    (getServerLocale as jest.Mock).mockResolvedValue('ru');
    (getT as jest.Mock).mockReturnValue(t);
    (useLanguage as jest.Mock).mockReturnValue({ locale: 'ru', t });
    const inCalls: unknown[][] = [];
    const rpc = jest.fn().mockResolvedValue({ data: ['ready'], error: null });
    (createSupabaseServerClient as jest.Mock).mockResolvedValue({ rpc, from: (table: string) => {
        const query = responseQuery(table === 'businesses'
            ? [{ id: 'ready', slug: 'ready', name: 'Ready', address: null, phones: [], contact_phone: null, categories: [], rating_score: null, logo_url: 'https://db.test/storage/v1/object/public/avatars/business-logos/ready/1.png' }]
            : [], 1) as unknown as Record<string, unknown>;
        if (table === 'businesses') query.in = (...args: unknown[]) => { inCalls.push(args); return query; };
        return query;
    } });

    render(await Home({ searchParams: Promise.resolve({}) }));

    expect(rpc).toHaveBeenCalledWith('public_bookable_business_ids');
    expect(inCalls).toContainEqual(['id', ['ready']]);
    expect(screen.getAllByRole('article')).toHaveLength(1);
    // Package 3: the salon photo replaces the initial on the card (SalonLogo keeps the letter underneath).
    expect(screen.getByTestId('salon-logo-image').getAttribute('src')).toContain('business-logos/ready/1.png');
});

it('shows the unavailable notice instead of empty salons when the rule cannot be read', async () => {
    const t = (key: string, fallback?: string) => ru[key as keyof typeof ru] ?? fallback ?? key;
    (getServerLocale as jest.Mock).mockResolvedValue('ru');
    (getT as jest.Mock).mockReturnValue(t);
    (useLanguage as jest.Mock).mockReturnValue({ locale: 'ru', t });
    const from = jest.fn();
    (createSupabaseServerClient as jest.Mock).mockResolvedValue({ rpc: () => Promise.resolve({ data: null, error: { message: 'down' } }), from });

    render(await Home({ searchParams: Promise.resolve({}) }));

    expect(screen.getByTestId('marketplace-service-unavailable')).toBeTruthy();
    expect(from).not.toHaveBeenCalled();
});
