/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { getServerLocale, getT } from '@/app/_components/i18n/server';
import Home from '@/app/page';
import { resolveViewerAudience } from '@/lib/clientAudience';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';

// Home of client direction C «Ритм» (docs/design/CLIENT_DESIGN_DIRECTION.md §3.1–§3.4, §5.1).
const mockPush = jest.fn();
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: jest.fn(), push: mockPush, refresh: mockRefresh }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/app/_components/i18n/server', () => ({ getServerLocale: jest.fn(), getT: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn() }));
// The home catalog is cached across requests in Next (audit A1); here every render reads it.
jest.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));
jest.mock('@/lib/clientAudience', () => ({ resolveViewerAudience: jest.fn() }));
jest.mock('@/lib/analyticsTrackEvent', () => ({ HomeViewTracker: () => null }));

// 2026-12-08 15:00 in Bishkek.
const NOW = new Date('2026-12-08T09:00:00Z');
const TODAY = '2026-12-08';

type Row = Record<string, unknown>;

function query(data: unknown[], count?: number, error: unknown = null) {
    const result = Promise.resolve({ data, count, error });
    return ['select', 'eq', 'in', 'contains', 'or', 'range', 'order'].reduce(
        (chain, method) => Object.assign(chain, { [method]: () => chain }), result,
    );
}

const SALONS: Row[] = [
    { id: 'aig', slug: 'aig', name: 'Айгерим Бьюти', address: 'Кыргызстан, Ош, улица Ленина, 205', review_avg: 4.8, review_count: 37, logo_url: null, cover_url: null },
    { id: 'nur', slug: 'nur', name: 'Нур Студия', address: null, review_avg: null, review_count: 0, logo_url: null, cover_url: null },
    { id: 'alt', slug: 'alt', name: 'Алтынай', address: null, review_avg: null, review_count: 0, logo_url: null, cover_url: null },
];
const BRANCHES: Row[] = [
    { id: 'aig-b', biz_id: 'aig', name: 'Центр', address: 'Кыргызстан, Ош, улица Ленина, 205' },
    { id: 'nur-b', biz_id: 'nur', name: 'Центр', address: 'Ош, улица Курманжан Датки, 12А' },
    { id: 'alt-b', biz_id: 'alt', name: 'Центр', address: 'Ош, Южная магистраль, 88' },
];
const SPECIALTY_SERVICES: Row[] = [
    { biz_id: 'aig', audience: 'all', specialty: { slug: 'nails', sort: 30 }, business: { audience: 'women' } },
    { biz_id: 'nur', audience: 'all', specialty: { slug: 'hair', sort: 10 }, business: { audience: 'women' } },
];

function setupDb({ salons = SALONS, failCatalog = false, services = SPECIALTY_SERVICES } = {}) {
    // The catalog page and the tile counts are SQL functions since audit A8; this stand-in answers them
    // from the rows above (a specialty keeps the salons with a service of it).
    const bySpecialty = (slug: string) => new Set(services
        .filter((row) => (row.specialty as { slug: string }).slug === slug).map((row) => row.biz_id));
    const rpc = jest.fn(async (name: string, args: Record<string, unknown> = {}) => {
        if (failCatalog) return { data: null, error: { message: 'down' } };
        if (name === 'public_catalog_businesses') {
            const rows = args.p_specialty ? salons.filter((row) => bySpecialty(String(args.p_specialty)).has(row.id)) : salons;
            return { data: { total: rows.length, rows }, error: null };
        }
        if (name === 'public_specialty_counts') {
            const slugs = [...new Set(services.map((row) => (row.specialty as { slug: string }).slug))];
            return { data: slugs.map((slug) => ({ slug, salon_count: bySpecialty(slug).size })), error: null };
        }
        throw new Error(`Unexpected rpc ${name}`);
    });
    (createSupabaseAnonClient as jest.Mock).mockReturnValue({
        rpc,
        from: (table: string) => {
            if (table === 'branches') return query(BRANCHES);
            throw new Error(`Unexpected table ${table}`);
        },
    });
    return rpc;
}

function setupLocale(locale: 'ru' | 'ky' | 'en' = 'ru') {
    const dictionary = { ru, ky, en }[locale] as Record<string, string>;
    const t = (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key;
    (getServerLocale as jest.Mock).mockResolvedValue(locale);
    (getT as jest.Mock).mockReturnValue(t);
    (useLanguage as jest.Mock).mockReturnValue({ locale, t });
    return dictionary;
}

function branch(id: string, mask: string, nearest: { day: string; startAt: string } | null) {
    return {
        branchId: `${id}-b`,
        status: 'ok',
        hours: [{ start: '09:00', end: '20:00' }],
        window: { start: '09:00', end: '20:00' },
        cellMin: 30,
        mask,
        freeCount: mask.split('').filter((cell) => cell === '1').length,
        nearest,
    };
}

const AVAILABILITY = {
    day: TODAY,
    generatedAt: NOW.toISOString(),
    businesses: [
        { bizId: 'aig', tz: 'Asia/Bishkek', hasPromotion: true, nearest: { branchId: 'aig-b', day: TODAY, startAt: '2026-12-08T10:15:00Z' }, branches: [branch('aig', '0000000000000011110111', { day: TODAY, startAt: '2026-12-08T10:15:00Z' })] },
        { bizId: 'nur', tz: 'Asia/Bishkek', hasPromotion: false, nearest: { branchId: 'nur-b', day: '2026-12-09', startAt: '2026-12-09T08:00:00Z' }, branches: [branch('nur', '0'.repeat(22), { day: '2026-12-09', startAt: '2026-12-09T08:00:00Z' })] },
        { bizId: 'alt', tz: 'Asia/Bishkek', hasPromotion: false, nearest: { branchId: 'alt-b', day: '2026-12-11', startAt: '2026-12-11T03:00:00Z' }, branches: [branch('alt', '0'.repeat(22), { day: '2026-12-11', startAt: '2026-12-11T03:00:00Z' })] },
    ],
};

function mockFetch({ availability = AVAILABILITY as unknown, availabilityOk = true, search = [] as Row[] } = {}) {
    const fetchMock = jest.fn(async (url: string) => {
        if (url.startsWith('/api/public/availability')) {
            return { ok: availabilityOk, status: availabilityOk ? 200 : 503, json: async () => (availabilityOk ? { ok: true, data: availability } : { ok: false }) };
        }
        if (url.startsWith('/api/mobile/businesses')) return { ok: true, status: 200, json: async () => ({ ok: true, data: search }) };
        if (url.startsWith('/api/profile/audience')) return { ok: true, status: 200, json: async () => ({ ok: true }) };
        throw new Error(`Unexpected fetch ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
}

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW, doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
    document.cookie = 'kezek_audience=; path=/; max-age=0';
    window.localStorage.clear();
    (resolveViewerAudience as jest.Mock).mockResolvedValue({ audience: 'women', signedIn: false, asked: true });
});

afterEach(() => jest.useRealTimers());

async function renderHome(params: Record<string, string> = {}) {
    const view = render(await Home({ searchParams: Promise.resolve(params) }));
    await act(async () => { await Promise.resolve(); });
    return view;
}

it.each(['ru', 'ky', 'en'] as const)('%s: free today first with the nearest time and the strip, the rest under «Позже»', async (locale) => {
    const dictionary = setupLocale(locale);
    setupDb();
    const fetchMock = mockFetch();

    await renderHome();

    // Availability is read without credentials, for the loaded page, sorted ids, the side.
    expect(fetchMock).toHaveBeenCalledWith(
        '/api/public/availability?day=2026-12-08&biz=aig%2Calt%2Cnur&audience=women',
        expect.objectContaining({ credentials: 'omit' }),
    );
    const free = await screen.findByTestId('home-section-free');
    expect(within(free).getByRole('heading').textContent).toBe(dictionary['home.section.freeToday']);
    const freeRow = within(free).getByTestId('salon-row');
    expect(freeRow.getAttribute('href')).toBe('/b/aig?branch=aig-b&d=2026-12-08');
    expect(within(freeRow).getByTestId('salon-row-nearest').textContent).toBe(`16:15${dictionary['home.row.today']}`);
    expect(within(freeRow).getByTestId('salon-row-promo').textContent).toBe(dictionary['home.row.promo']);
    expect(within(freeRow).getByTestId('availability-strip')).toBeTruthy();
    // The row is one link whose label carries everything; the short address is shown.
    expect(freeRow.textContent).toContain('улица Ленина, 205');
    expect(freeRow.querySelector('.sr-only')?.textContent).toContain(dictionary['home.row.nearestA11y'].replace('{when}', `${dictionary['home.row.today']} 16:15`));

    const later = screen.getByTestId('home-section-later');
    expect(within(later).getByRole('heading').textContent).toBe(dictionary['home.section.later']);
    const laterRows = within(later).getAllByTestId('salon-row');
    expect(laterRows.map((row) => row.getAttribute('data-salon'))).toEqual(['nur', 'alt']);
    expect(within(laterRows[0]).getByTestId('salon-row-nearest').textContent).toBe(`14:00${dictionary['home.row.tomorrow']}`);
    // No strips under «Позже»; the link carries the salon's own nearest day.
    expect(within(later).queryByTestId('availability-strip')).toBeNull();
    expect(laterRows[1].getAttribute('href')).toBe('/b/alt?branch=alt-b&d=2026-12-11');
});

it('shows row skeletons until availability answers, then the sections', async () => {
    setupLocale();
    setupDb();
    let resolve: (value: unknown) => void = () => {};
    global.fetch = jest.fn(() => new Promise((done) => { resolve = done; })) as unknown as typeof fetch;

    await renderHome();
    expect(screen.getByTestId('home-loading')).toBeTruthy();
    expect(screen.getAllByTestId('salon-row-skeleton')).toHaveLength(3);

    await act(async () => { resolve({ ok: true, status: 200, json: async () => ({ ok: true, data: AVAILABILITY }) }); });
    expect(await screen.findByTestId('home-section-free')).toBeTruthy();
});

it('a failed availability read keeps every salon in one list without times (never «всё занято»)', async () => {
    setupLocale();
    setupDb();
    mockFetch({ availabilityOk: false });

    await renderHome();

    await waitFor(() => expect(screen.getAllByTestId('salon-row')).toHaveLength(3));
    expect(screen.getByRole('heading', { name: ru['home.list.title'] })).toBeTruthy();
    expect(screen.queryByTestId('home-all-booked')).toBeNull();
    expect(screen.queryByTestId('salon-row-nearest')).toBeNull();
});

it('everything booked today says so and offers tomorrow; the switch reloads for that day and keeps it in the URL', async () => {
    setupLocale();
    setupDb();
    const busy = { ...AVAILABILITY, businesses: AVAILABILITY.businesses.slice(1) };
    const fetchMock = mockFetch({ availability: busy });
    const replaceState = jest.spyOn(window.history, 'replaceState');

    await renderHome();

    const booked = await screen.findByTestId('home-all-booked');
    expect(booked.textContent).toContain(ru['home.section.allBooked']);
    fireEvent.click(within(booked).getByRole('button', { name: ru['home.section.seeTomorrow'] }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('day=2026-12-09'), expect.anything(),
    ));
    expect(replaceState.mock.calls.at(-1)?.[2]).toBe('/?d=tomorrow');
    expect(screen.getByRole('radio', { name: ru['home.day.tomorrow'] }).getAttribute('aria-checked')).toBe('true');
});

it('«Другой день» opens the 14-day sheet; the picked date replaces the third segment', async () => {
    setupLocale();
    setupDb();
    mockFetch();

    await renderHome();
    fireEvent.click(screen.getByRole('radio', { name: ru['home.day.other'] }));
    const sheet = screen.getByRole('dialog', { name: ru['home.day.sheetTitle'] });
    const days = within(sheet).getAllByRole('radio');
    expect(days).toHaveLength(14);
    fireEvent.click(within(sheet).getByRole('radio', { name: 'Пт, 11 дек.' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('radio', { name: 'Пт, 11 дек.' }).getAttribute('aria-checked')).toBe('true');
});

it('tiles: only specialties with salons, in order; a tile toggles the `s` filter', async () => {
    setupLocale();
    setupDb();
    mockFetch();

    await renderHome({ d: 'tomorrow' });

    const tiles = within(screen.getByTestId('service-tiles')).getAllByRole('button');
    expect(tiles.map((tile) => tile.textContent)).toEqual([ru['home.specialty.hair'], ru['home.specialty.nails']]);
    fireEvent.click(tiles[1]);
    expect(mockPush).toHaveBeenCalledWith('/?s=nails&d=tomorrow', { scroll: false });
});

it('a chosen tile is pressed and clears itself; the list asks availability for that specialty', async () => {
    setupLocale();
    setupDb();
    const fetchMock = mockFetch();

    await renderHome({ s: 'nails' });

    const nails = screen.getByRole('button', { name: ru['home.specialty.nails'] });
    expect(nails.getAttribute('aria-pressed')).toBe('true');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('specialty=nails'), expect.anything());
    fireEvent.click(nails);
    expect(mockPush).toHaveBeenCalledWith('/', { scroll: false });
});

it('no specialty on any service (prod today): no tiles row, the rest of home works', async () => {
    setupLocale();
    setupDb({ services: [] });
    mockFetch();

    await renderHome();

    expect(screen.queryByTestId('service-tiles')).toBeNull();
    expect(screen.getByTestId('day-switch')).toBeTruthy();
    expect(await screen.findByTestId('home-section-free')).toBeTruthy();
});

it('one specialty: the sheet of the search asks nothing above an empty place', async () => {
    setupLocale();
    setupDb({ services: SPECIALTY_SERVICES.slice(0, 1) });
    mockFetch();

    await renderHome();
    fireEvent.click(within(screen.getByTestId('search-dock')).getByTestId('search-field'));

    const sheet = screen.getByTestId('search-sheet');
    expect(within(sheet).queryByRole('heading', { name: ru['home.question'] })).toBeNull();
    expect(within(sheet).getByTestId('search-example')).toBeTruthy();
});

it('a search that found nothing offers all salons', async () => {
    setupLocale();
    setupDb({ salons: [] });
    mockFetch();

    await renderHome({ q: 'клининг' });

    expect(screen.getByText(ru['home.empty.title'])).toBeTruthy();
    expect(screen.getByRole('link', { name: ru['home.empty.showAll'] }).getAttribute('href')).toBe('/');
});

it('a tile with no salons says so and offers all salons', async () => {
    setupLocale();
    setupDb({ salons: [] });
    mockFetch();

    await renderHome({ s: 'massage' });

    expect(screen.getByText(ru['home.empty.specialty'])).toBeTruthy();
    expect(screen.getByRole('link', { name: ru['home.empty.showAll'] }).getAttribute('href')).toBe('/');
});

it('a catalogue failure shows the error instead of empty salons; tiles, switch and search stay', async () => {
    setupLocale();
    const rpc = setupDb({ failCatalog: true });
    mockFetch();

    await renderHome();

    expect(rpc).toHaveBeenCalled();
    expect(screen.getByTestId('marketplace-service-unavailable').textContent).toContain(ru['common.loadFailed.title']);
    expect(screen.getByTestId('day-switch')).toBeTruthy();
    expect(screen.getByTestId('search-dock')).toBeTruthy();
});

it('search: the dock opens the sheet, typing lists salons, Enter applies the query and remembers it', async () => {
    setupLocale();
    setupDb();
    const fetchMock = mockFetch({ search: [{ id: 'aig', slug: 'aig', name: 'Айгерим Бьюти', address: null, review_avg: null, review_count: 0 }] });

    await renderHome();
    fireEvent.click(within(screen.getByTestId('search-dock')).getByTestId('search-field'));
    const sheet = screen.getByTestId('search-sheet');
    fireEvent.change(within(sheet).getByTestId('search-input'), { target: { value: 'Айг' } });
    await act(async () => { jest.advanceTimersByTime(260); });

    expect(fetchMock).toHaveBeenCalledWith(
        '/api/mobile/businesses?search=%D0%90%D0%B9%D0%B3&limit=8&audience=women',
        expect.objectContaining({ credentials: 'omit' }),
    );
    const results = await within(sheet).findByTestId('search-results');
    expect(within(results).getByTestId('salon-row').getAttribute('href')).toBe('/b/aig');

    fireEvent.submit(within(sheet).getByRole('search'));
    expect(mockPush).toHaveBeenCalledWith('/?q=%D0%90%D0%B9%D0%B3', { scroll: false });
    expect(JSON.parse(window.localStorage.getItem('kezek_recent_searches') ?? '[]')).toEqual(['Айг']);
});

it('a query shows «По запросу» with a clear button instead of the section titles', async () => {
    setupLocale();
    setupDb();
    mockFetch();

    await renderHome({ q: 'Ай' });

    const header = screen.getByTestId('home-search-results');
    expect(header.textContent).toContain(ru['home.search.resultsFor'].replace('{q}', 'Ай'));
    expect(within(header).getByRole('link', { name: ru['home.search.clear'] }).getAttribute('href')).toBe('/');
    await waitFor(() => expect(screen.getAllByTestId('salon-row')).toHaveLength(3));
    expect(screen.queryByTestId('home-section-later')).toBeNull();
});
