/** @jest-environment jsdom */
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import { ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { getServerLocale, getT } from '@/app/_components/i18n/server';
import Home from '@/app/page';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';

// «Для кого» on home C (docs/AUDIENCE_SPLIT.md; direction §5.1 item 3): the first-visit question, then
// the «Женщинам ▾» dropdown with Женщинам / Мужчинам / Всем.
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: jest.fn(), push: jest.fn(), refresh: mockRefresh }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/app/_components/i18n/server', () => ({ getServerLocale: jest.fn(), getT: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn() }));
// The home catalog is cached across requests in Next (audit A1); here every render reads it.
jest.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));
jest.mock('@/lib/clientAudience', () => ({ resolveViewerAudience: jest.fn() }));
jest.mock('@/lib/analyticsTrackEvent', () => ({ HomeViewTracker: () => null }));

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
    // The catalog page and the tiles are SQL functions since audit A8.
    const rpc = jest.fn(async (name: string) => (name === 'public_catalog_businesses'
        ? { data: { total: businesses.length, rows: businesses }, error: null }
        : { data: [], error: null }));
    (createSupabaseAnonClient as jest.Mock).mockReturnValue({
        rpc,
        from: (table: string) => responseQuery(table === 'businesses' ? businesses : [], businesses.length),
    });
    return rpc;
}

const salon = { id: 'b1', slug: 'b1', name: 'Barber', address: null, review_avg: null, review_count: 0 };

let fetchMock: jest.Mock;
beforeEach(() => {
    jest.clearAllMocks();
    document.cookie = 'kezek_audience=; path=/; max-age=0';
    // Availability is not part of these cases: it fails and rows stay without times.
    fetchMock = jest.fn(async (url: string) => (url.startsWith('/api/profile/audience')
        ? { ok: true, status: 200, json: async () => ({ ok: true }) }
        : { ok: false, status: 503, json: async () => ({ ok: false }) }));
    global.fetch = fetchMock as unknown as typeof fetch;
});

async function renderHome(params: Record<string, string> = {}) {
    render(await Home({ searchParams: Promise.resolve(params) }));
    await act(async () => { await Promise.resolve(); });
}

it('first visit: the whole catalogue and the question; an answer is saved in the cookie and replaces it', async () => {
    (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: null, signedIn: false, asked: false });
    const rpc = setup([salon]);

    await renderHome();

    expect(rpc.mock.calls.find(([name]) => name === 'public_catalog_businesses')?.[1]).not.toHaveProperty('p_audience');
    const prompt = screen.getByTestId('audience-prompt');
    expect(prompt.textContent).toContain(ru['audience.prompt.title']);
    expect(screen.queryByTestId('audience-dropdown')).toBeNull();
    await act(async () => { fireEvent.click(within(prompt).getByRole('button', { name: ru['audience.option.men'] })); });
    expect(document.cookie).toContain('kezek_audience=men');
    // A guest has no profile to save to.
    expect(fetchMock).not.toHaveBeenCalledWith('/api/profile/audience', expect.anything());
    expect(mockRefresh).toHaveBeenCalled();
    expect(screen.queryByTestId('audience-prompt')).toBeNull();
    expect(screen.getByTestId('audience-dropdown').textContent).toBe(ru['audience.option.men']);
});

it('«Всем» on the first visit is remembered as `all`, so the question is not asked again', async () => {
    (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: null, signedIn: false, asked: false });
    setup([salon]);

    await renderHome();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ru['audience.option.all'] })); });

    expect(document.cookie).toContain('kezek_audience=all');
    expect(screen.getByTestId('audience-dropdown').textContent).toBe(ru['audience.option.all']);
});

it('with a side: the list is narrowed in SQL; the dropdown sheet switches it and saves the profile', async () => {
    (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: 'men', signedIn: true, asked: true });
    const rpc = setup([salon]);

    await renderHome();

    expect(rpc).toHaveBeenCalledWith('public_catalog_businesses', expect.objectContaining({ p_audience: 'men' }));
    expect(screen.queryByTestId('audience-prompt')).toBeNull();
    fireEvent.click(screen.getByTestId('audience-dropdown'));
    const sheet = screen.getByRole('dialog', { name: ru['audience.prompt.title'] });
    expect(within(sheet).getByRole('radio', { name: ru['audience.option.men'] }).getAttribute('aria-checked')).toBe('true');
    await act(async () => { fireEvent.click(within(sheet).getByRole('radio', { name: ru['audience.option.all'] })); });

    expect(fetchMock).toHaveBeenCalledWith('/api/profile/audience', expect.objectContaining({ method: 'POST', body: JSON.stringify({ audience: null }) }));
    expect(document.cookie).toContain('kezek_audience=all');
});

it('a failed profile save undoes the switch and says so, without a refresh', async () => {
    (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: 'men', signedIn: true, asked: true });
    setup([salon]);
    document.cookie = 'kezek_audience=men; path=/';
    fetchMock.mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({ ok: false }) }));

    await renderHome();
    fireEvent.click(screen.getByTestId('audience-dropdown'));
    await act(async () => { fireEvent.click(screen.getByRole('radio', { name: ru['audience.option.women'] })); });

    expect(document.cookie).toContain('kezek_audience=men');
    expect(screen.getByTestId('audience-dropdown').textContent).toBe(ru['audience.option.men']);
    expect(screen.getByText(ru['audience.saveError'])).toBeTruthy();
    expect(mockRefresh).not.toHaveBeenCalled();
});

it('an empty side says so and offers the other side', async () => {
    (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: 'men', signedIn: false, asked: true });
    setup([]);

    await renderHome();

    const empty = screen.getByTestId('audience-empty');
    expect(empty.textContent).toContain(ru['audience.empty.men']);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ru['audience.empty.showWomen'] })); });
    expect(document.cookie).toContain('kezek_audience=women');
    // «Показать все»: the choice of a side can be dropped right here.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ru['audience.empty.showAll'] })); });
    expect(document.cookie).not.toMatch(/kezek_audience=(women|men)/);
});

it('a search with no result is «Ничего не нашли», not the side message', async () => {
    (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: 'men', signedIn: false, asked: true });
    setup([]);

    await renderHome({ q: 'zzz' });

    expect(screen.queryByTestId('audience-empty')).toBeNull();
    expect(screen.getByText(ru['home.empty.title'])).toBeTruthy();
    expect(screen.getByText(ru['home.search.hint'])).toBeTruthy();
});
