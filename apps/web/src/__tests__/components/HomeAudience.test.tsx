/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react';

import { ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { getServerLocale, getT } from '@/app/_components/i18n/server';
import Home from '@/app/page';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

// «Для кого» on the home catalog (docs/AUDIENCE_SPLIT.md).
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: jest.fn(), push: jest.fn(), refresh: mockRefresh }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/app/_components/i18n/server', () => ({ getServerLocale: jest.fn(), getT: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock('@/lib/clientAudience', () => ({ resolveViewerAudience: jest.fn() }));
jest.mock('@/lib/analyticsTrackEvent', () => ({ HomeViewTracker: () => null }));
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

const t = (key: string, fallback?: string) => ru[key as keyof typeof ru] ?? fallback ?? key;

function setup(businesses: unknown[]) {
    (getServerLocale as jest.Mock).mockResolvedValue('ru');
    (getT as jest.Mock).mockReturnValue(t);
    (useLanguage as jest.Mock).mockReturnValue({ locale: 'ru', t });
    const rpc = jest.fn().mockResolvedValue({ data: businesses.map((row) => (row as { id: string }).id), error: null });
    (createSupabaseServerClient as jest.Mock).mockResolvedValue({
        rpc,
        from: (table: string) => responseQuery(table === 'businesses' ? businesses : [], businesses.length),
    });
    return rpc;
}

const salon = { id: 'b1', slug: 'b1', name: 'Barber', address: null, phones: [], contact_phone: null, categories: [], rating_score: null };

beforeEach(() => {
    jest.clearAllMocks();
    document.cookie = 'kezek_audience=; path=/; max-age=0';
    global.fetch = jest.fn().mockResolvedValue({ ok: true });
});

it('without a choice: the whole catalog and the first-visit card; a choice is saved in the cookie', async () => {
    (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: null, signedIn: false });
    const rpc = setup([salon]);

    render(await Home({ searchParams: Promise.resolve({}) }));

    expect(rpc).toHaveBeenCalledWith('public_bookable_business_ids');
    expect(screen.getByTestId('audience-prompt').textContent).toContain(ru['audience.prompt.title']);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ru['audience.option.men'] })); });
    expect(document.cookie).toContain('kezek_audience=men');
    // A guest has no profile to save to.
    expect(global.fetch).not.toHaveBeenCalled();
    expect(mockRefresh).toHaveBeenCalled();
});

it('with a side: the list is narrowed in SQL and the switch replaces the card', async () => {
    (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: 'men', signedIn: true });
    const rpc = setup([salon]);

    render(await Home({ searchParams: Promise.resolve({}) }));

    expect(rpc).toHaveBeenCalledWith('public_bookable_business_ids_for', { p_audience: 'men' });
    expect(screen.queryByTestId('audience-prompt')).toBeNull();
    const men = screen.getByRole('button', { name: ru['audience.option.men'] });
    expect(men.getAttribute('aria-pressed')).toBe('true');

    // A signed-in client's switch also saves to the profile.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ru['audience.option.women'] })); });
    expect(global.fetch).toHaveBeenCalledWith('/api/profile/audience', expect.objectContaining({ method: 'POST', body: JSON.stringify({ audience: 'women' }) }));
});

it('a failed profile save undoes the switch: cookie and highlight go back, no refresh', async () => {
    (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: 'men', signedIn: true });
    setup([salon]);
    document.cookie = 'kezek_audience=men; path=/';
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 500 });

    render(await Home({ searchParams: Promise.resolve({}) }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ru['audience.option.women'] })); });

    expect(document.cookie).toContain('kezek_audience=men');
    expect(screen.getByRole('button', { name: ru['audience.option.men'] }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe(ru['audience.saveError']);
    expect(mockRefresh).not.toHaveBeenCalled();
});

it('an empty side says so and offers the other side', async () => {
    (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: 'men', signedIn: false });
    setup([]);

    render(await Home({ searchParams: Promise.resolve({}) }));

    const empty = screen.getByTestId('audience-empty');
    expect(empty.textContent).toContain(ru['audience.empty.men']);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ru['audience.empty.showWomen'] })); });
    expect(document.cookie).toContain('kezek_audience=women');
});

it('a search with no result keeps the usual empty state', async () => {
    (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: 'men', signedIn: false });
    setup([]);

    render(await Home({ searchParams: Promise.resolve({ q: 'zzz' }) }));

    expect(screen.queryByTestId('audience-empty')).toBeNull();
});
