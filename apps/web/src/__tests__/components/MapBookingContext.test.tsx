/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { homeToday } from '@/app/_components/home/homeModel';
import MapPageClient from '@/app/map/MapPageClient';
import { branchBookingHref } from '@/app/map/branchBookingHref';
import { clearMapAvailabilityCache } from '@/app/map/mapAvailability';

import { fakeMap } from '../helpers/fakeMap';

const WORDS: Record<string, string> = {
    'home.row.today': 'сегодня',
    'common.map.freeToday': 'есть свободное время сегодня',
    'common.map.km': 'км',
    'home.row.tomorrow': 'завтра',
    'home.row.promo': 'Акция',
    'home.row.noTime': 'Нет мест на 2 недели',
    'home.row.nearestA11y': 'ближайшее время {when}',
};
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ t: (key: string, fallback?: string) => WORDS[key] ?? fallback ?? key, locale: 'ru' }),
}));

const drawn = fakeMap();
const mockLoadMapLibrary = jest.fn(async () => drawn.library as unknown);
jest.mock('@/lib/mapLibrary', () => ({ loadMapLibrary: () => mockLoadMapLibrary() }));

const map = () => drawn.maps.at(-1)!;
const pin = (name: RegExp) => drawn.marks.find((mark) => name.test(mark.options.element.getAttribute('aria-label') ?? ''))!;
/** On a phone the map is loaded when the person looks at it. */
const lookAtMap = async () => {
    fireEvent.click(screen.getByRole('radio', { name: 'Карта' }));
    await waitFor(() => expect(drawn.marks).toHaveLength(2));
    act(() => map().arrive());
};

const BIZ_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const BIZ_B = 'bbbbbbbb-0000-4000-8000-000000000002';

function branches() {
    return [
        {
            id: 'branch-1', businessId: BIZ_B, businessName: 'Business', businessSlug: 'test-biz', branchName: 'Branch One',
            address: 'Кыргызстан, Ош, Ленина 1', lat: 40, lon: 72, categoryId: 'salon', categoryName: 'Salon',
            businessCoverUrl: 'https://example.test/cover.jpg', businessLogoUrl: null, reviewAvg: 4.8, reviewCount: 37,
        },
        {
            id: 'branch-2', businessId: BIZ_A, businessName: 'Other', businessSlug: 'other', branchName: 'Branch Two',
            address: 'Street Two', lat: 40.1, lon: 72.1, categoryId: 'salon', categoryName: 'Salon',
            businessCoverUrl: null, businessLogoUrl: null, reviewAvg: null, reviewCount: 1,
        },
    ];
}

function availabilityAnswer(today: string) {
    return {
        day: today,
        generatedAt: `${today}T00:00:00Z`,
        businesses: [
            {
                bizId: BIZ_B, tz: 'Asia/Bishkek', hasPromotion: true,
                nearest: { branchId: 'branch-1', day: today, startAt: `${today}T08:00:00Z` },
                branches: [{
                    branchId: 'branch-1', status: 'ok', hours: [], window: { start: '09:00', end: '21:00' }, cellMin: 30,
                    mask: '0'.repeat(24), freeCount: 3, nearest: { day: today, startAt: `${today}T08:00:00Z` },
                }],
            },
            {
                bizId: BIZ_A, tz: 'Asia/Bishkek', hasPromotion: false, nearest: null,
                branches: [{
                    branchId: 'branch-2', status: 'ok', hours: [], window: { start: '09:00', end: '21:00' }, cellMin: 30,
                    mask: '0'.repeat(24), freeCount: 0, nearest: null,
                }],
            },
        ],
    };
}

function mockFetch({ availability = 'ok' as 'ok' | 'fail' } = {}) {
    const today = homeToday();
    const fetchMock = jest.fn(async (url: string) => {
        if (url.startsWith('/api/branches/map')) return { ok: true, json: async () => ({ ok: true, data: branches() }) };
        if (url.startsWith('/api/public/availability')) {
            if (availability === 'fail') return { ok: false, status: 503, json: async () => ({ ok: false }) };
            return { ok: true, json: async () => ({ ok: true, data: availabilityAnswer(today) }) };
        }
        throw new Error(`unexpected ${url}`);
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
}

beforeEach(() => {
    drawn.maps.length = 0;
    drawn.marks.length = 0;
    mockLoadMapLibrary.mockClear();
    clearMapAvailabilityCache();
});

it('a list row is one button with the composed label and opens the card with «Записаться» to the salon page', async () => {
    mockFetch();
    render(<MapPageClient />);
    const row = await screen.findByRole('button', { name: /^Other, Branch Two, Новое, Street Two/ });
    expect(screen.queryByRole('link', { name: 'Записаться' })).toBeNull();

    fireEvent.click(row);

    const card = screen.getByTestId('map-branch-card');
    expect(within(card).getByRole('link', { name: 'Записаться' }).getAttribute('href')).toBe('/b/other?branch=branch-2');
    // The name opens the salon too; a screen reader and the keyboard meet the page once, by «Записаться».
    const name = within(card).getByTestId('map-card-open');
    expect(name.getAttribute('href')).toBe('/b/other?branch=branch-2');
    expect(name.getAttribute('aria-hidden')).toBe('true');
    expect(name.tabIndex).toBe(-1);
    const route = within(card).getByRole('link', { name: 'Маршрут' });
    expect(route.getAttribute('href')).toBe('https://www.google.com/maps/dir/?api=1&destination=40.1%2C72.1');
    expect(route.getAttribute('target')).toBe('_blank');
    expect(row.getAttribute('aria-pressed')).toBe('true');
});

it('shows the rating, the nearest time today and «Акция» from S3, asked without cookies for sorted businesses', async () => {
    const fetchMock = mockFetch();
    render(<MapPageClient />);

    const row = await screen.findByRole('button', { name: /Business, Branch One, ★ 4\.8, Кыргызстан, Ош, Ленина 1, Акция, ближайшее время сегодня 14:00/ });
    expect(within(row).getByTestId('map-branch-nearest').textContent).toBe('14:00сегодня');
    expect(within(row).getByTestId('map-branch-promo')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Other.*Нет мест на 2 недели/ })).toBeTruthy();

    const call = fetchMock.mock.calls.find(([url]) => String(url).startsWith('/api/public/availability'));
    expect(call).toBeTruthy();
    const url = new URL(String(call![0]), 'https://kezek.test');
    expect(url.searchParams.get('biz')).toBe(`${BIZ_A},${BIZ_B}`);
    expect(url.searchParams.get('day')).toBe(homeToday());
    expect((call as unknown as [string, RequestInit])[1].credentials).toBe('omit');
});

it('a phone loads the map when the person looks at it, a wide page at once', async () => {
    mockFetch();
    const { unmount } = render(<MapPageClient />);
    await screen.findByRole('button', { name: /^Other, Branch Two/ });
    expect(mockLoadMapLibrary).not.toHaveBeenCalled();
    await lookAtMap();
    expect(mockLoadMapLibrary).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Загрузка карты...')).toBeNull();
    unmount();
    expect(map().removed).toBe(true);

    Object.defineProperty(window, 'matchMedia', { configurable: true, value: (query: string) => ({ matches: query.includes('min-width'), addEventListener: jest.fn(), removeEventListener: jest.fn() }) });
    try {
        render(<MapPageClient />);
        await waitFor(() => expect(drawn.marks).toHaveLength(2));
    } finally {
        delete (window as { matchMedia?: unknown }).matchMedia;
    }
});

it('a map that comes back (a tablet turned over) says that it loads and opens where it was left', async () => {
    mockFetch();
    let wide = true;
    const listeners = new Set<() => void>();
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: (query: string) => ({
        matches: query.includes('min-width') && wide, addEventListener: (_: string, changed: () => void) => listeners.add(changed), removeEventListener: (_: string, changed: () => void) => listeners.delete(changed),
    }) });
    const turn = (to: boolean) => act(async () => { wide = to; [...listeners].forEach((changed) => changed()); });
    try {
        render(<MapPageClient />);
        await waitFor(() => expect(drawn.marks).toHaveLength(2));
        await act(async () => map().arrive());
        expect(screen.queryByText('Загрузка карты...')).toBeNull();
        expect(map().getCanvas().getAttribute('aria-label')).toBe('Карта');
        map().view = { lat: 40.61, lon: 72.91, zoom: 15 };

        await turn(false);
        expect(map().removed).toBe(true);
        await turn(true);
        await waitFor(() => expect(drawn.maps).toHaveLength(2));
        expect(screen.getByText('Загрузка карты...')).toBeTruthy();
        expect(map().options).toMatchObject({ center: [72.91, 40.61], zoom: 15 });
    } finally {
        delete (window as { matchMedia?: unknown }).matchMedia;
    }
});

it('draws ink pins with a violet core and a label for branches free today', async () => {
    mockFetch();
    render(<MapPageClient />);
    await screen.findByTestId('map-branch-nearest');
    await lookAtMap();

    const free = pin(/^Business/).options.element;
    expect(free.getAttribute('aria-label')).toBe('Business, Branch One, есть свободное время сегодня');
    expect(free.dataset.free).toBe('true');
    expect(free.innerHTML).toContain('var(--free)');
    expect(pin(/^Business/).place).toEqual({ lat: 40, lng: 72 });
    const busy = pin(/^Other, Branch Two$/).options.element;
    expect(busy.dataset.free).toBe('false');
    expect(busy.innerHTML).not.toContain('var(--free)');
    // One map for the whole visit: new times and a chosen pin only change the marks.
    expect(drawn.maps).toHaveLength(1);
});

it('keeps rows, card and pins without times when S3 fails', async () => {
    mockFetch({ availability: 'fail' });
    render(<MapPageClient />);
    const row = await screen.findByRole('button', { name: /^Business, Branch One, ★ 4\.8/ });
    await act(async () => {});
    expect(within(row).queryByTestId('map-branch-nearest')).toBeNull();
    expect(screen.queryByText('Нет мест на 2 недели')).toBeNull();
    fireEvent.click(row);
    expect(within(screen.getByTestId('map-branch-card')).getByRole('link', { name: 'Записаться' }).getAttribute('href')).toBe('/b/test-biz?branch=branch-1');
    await waitFor(() => expect(drawn.marks).toHaveLength(2));
    expect(drawn.marks.every((mark) => mark.options.element.dataset.free === 'false')).toBe(true);
});

describe('the card and the line that names who the map is from (B-087)', () => {
    /** jsdom has no layout: the map is 351 or 900 wide, the card as on a phone or as on a desktop. */
    const layout = (mapWidth: number, cardWidth: number) => {
        const size = (name: 'offsetWidth' | 'offsetHeight', value: (element: HTMLElement) => number) =>
            jest.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(function (this: HTMLElement) { return value(this); });
        size('offsetWidth', (element) => (element.dataset.testid === 'map-branch-card' ? cardWidth : mapWidth));
        size('offsetHeight', (element) => (element.dataset.testid === 'map-branch-card' ? 313 : 480));
    };
    afterEach(() => jest.restoreAllMocks());
    const openMap = async () => {
        mockFetch();
        render(<MapPageClient />);
        const row = await screen.findByRole('button', { name: /^Other, Branch Two/ });
        await lookAtMap();
        return row;
    };

    it('leaves the strip along the edge free, and on a phone the chosen salon is above the card', async () => {
        layout(351, 327);
        fireEvent.click(await openMap());
        expect(screen.getByTestId('map-branch-card').className).toContain('bottom-8');
        // The card and the line take 345 of the 480, so the middle of what is left lies so much higher.
        const above = [0, -172.5];
        await waitFor(() => expect(map().moves).toEqual([{ center: [72.1, 40.1], zoom: 14, offset: above, duration: 200 }]));

        // A press on a pin: the same, but the map stays as near as it was.
        fireEvent.click(pin(/^Business/).options.element);
        await waitFor(() => expect(map().moves.at(-1)).toEqual({ center: [72, 40], offset: above, duration: 200 }));
    });

    it('a wide map stays where it is: the card takes a corner', async () => {
        layout(900, 352);
        fireEvent.click(await openMap());
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
        expect(map().moves).toEqual([{ center: [72.1, 40.1], zoom: 14, offset: [0, 0], duration: 200 }]);

        // The same row again brings the map back to the place.
        fireEvent.click(screen.getByRole('button', { name: /^Other, Branch Two/ }));
        await waitFor(() => expect(map().moves).toHaveLength(2));
    });
});

it('shows the 2.4 : 1 salon cover on the card only when the salon has one', async () => {
    mockFetch();
    render(<MapPageClient />);
    fireEvent.click(await screen.findByRole('button', { name: /^Business, Branch One/ }));
    const cover = within(screen.getByTestId('map-branch-card')).getByTestId('salon-cover');
    expect(cover.className).toContain('aspect-[12/5]');
    fireEvent.click(screen.getByRole('button', { name: /^Other, Branch Two/ }));
    expect(within(screen.getByTestId('map-branch-card')).queryByTestId('salon-cover')).toBeNull();
});

it('keeps the card and «Записаться» above the veil when the map provider is unavailable', async () => {
    mockFetch();
    mockLoadMapLibrary.mockRejectedValueOnce(new Error('no network'));
    render(<MapPageClient />);
    fireEvent.click(await screen.findByRole('button', { name: /^Business, Branch One/ }));
    expect(await screen.findByTestId('map-provider-unavailable')).toBeTruthy();
    const card = screen.getByTestId('map-branch-card');
    expect(card.className).toContain('z-20');
    expect(within(card).getByRole('link', { name: 'Записаться' }).getAttribute('href')).toBe('/b/test-biz?branch=branch-1');

    fireEvent.click(screen.getByRole('button', { name: 'Попробовать снова' }));
    await waitFor(() => expect(drawn.maps).toHaveLength(1));
    // The map itself is here, but not one piece of the town has come.
    act(() => map().fire('load'));
    expect(screen.getByTestId('map-provider-unavailable')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Попробовать снова' }));
    await waitFor(() => expect(drawn.maps).toHaveLength(2));
    act(() => map().arrive());
    expect(screen.queryByTestId('map-provider-unavailable')).toBeNull();
});

it('encodes a business path separately from branch query identity', () => {
    expect(branchBookingHref('business / test', 'branch&x=1')).toBe('/b/business%20%2F%20test?branch=branch%26x%3D1');
});
