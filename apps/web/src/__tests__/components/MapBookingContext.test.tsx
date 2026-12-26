/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { homeToday } from '@/app/_components/home/homeModel';
import MapPageClient from '@/app/map/MapPageClient';
import { branchBookingHref } from '@/app/map/branchBookingHref';
import { clearMapAvailabilityCache } from '@/app/map/mapAvailability';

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

const templates: string[] = [];
const placemarks: Array<{ coords: [number, number]; props: Record<string, unknown>; options: Record<string, unknown> }> = [];
const mapOptions: unknown[] = [];
const setCenter = jest.fn();
const setDefaultMargin = jest.fn();
const ymapsMock = {
    Map: class {
        constructor(_element: HTMLElement, _state: object, options: object) { mapOptions.push(options); }
        geoObjects = { add: jest.fn(), removeAll: jest.fn() };
        controls = { add: jest.fn() };
        container = { fitToViewport: jest.fn() };
        margin = { setDefaultMargin };
        setCenter = setCenter;
        destroy = jest.fn();
    },
    control: { ZoomControl: class {} },
    Placemark: class {
        events = { add: jest.fn((_type: string, press: () => void) => { pins.set(this.coords.join(), press); }) };
        constructor(private coords: [number, number], props: Record<string, unknown>, options: Record<string, unknown>) {
            placemarks.push({ coords, props, options });
        }
    },
    templateLayoutFactory: {
        createClass: (template: string) => {
            templates.push(template);
            return template;
        },
    },
};
/** The last pin drawn at a place, and what a press on it does. */
const pins = new Map<string, () => void>();
const mockLoadYandexMaps = jest.fn(async () => ymapsMock as unknown);
jest.mock('@/lib/yamaps', () => ({ loadYandexMaps: () => mockLoadYandexMaps() }));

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
    templates.length = 0;
    placemarks.length = 0;
    pins.clear();
    setCenter.mockClear();
    setDefaultMargin.mockClear();
    clearMapAvailabilityCache();
    (window as unknown as { ymaps?: unknown }).ymaps = ymapsMock;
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

it('draws ink pins with a violet core and a label for branches free today', async () => {
    mockFetch();
    render(<MapPageClient />);
    await screen.findByTestId('map-branch-nearest');
    await waitFor(() => expect(templates.some((html) => html.includes('data-free="true"'))).toBe(true));

    const free = templates.filter((html) => html.includes('data-free="true"')).at(-1)!;
    expect(free).toContain('aria-label="Business, Branch One, есть свободное время сегодня"');
    expect(free).toContain('background:var(--free)');
    const busy = templates.filter((html) => html.includes('aria-label="Other, Branch Two"')).at(-1)!;
    expect(busy).toContain('data-free="false"');
    expect(placemarks.at(-1)?.options.hasBalloon).toBe(false);
    // The places of Yandex itself are off: their server is not in our CSP (B-081).
    expect(mapOptions.at(-1)).toEqual({ yandexMapDisablePoiInteractivity: true });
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
    expect(templates.every((html) => html.includes('data-free="false"'))).toBe(true);
});

describe('the card and the marks of Yandex (B-087)', () => {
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
        await waitFor(() => expect(pins.size).toBe(2));
        return row;
    };

    it('leaves the strip along the edge free, and on a phone the chosen salon is above the card', async () => {
        layout(351, 327);
        fireEvent.click(await openMap());
        expect(screen.getByTestId('map-branch-card').className).toContain('bottom-10');
        await waitFor(() => expect(setDefaultMargin).toHaveBeenLastCalledWith([0, 0, 353, 0]));
        expect(setCenter).toHaveBeenLastCalledWith([40.1, 72.1], 14, { duration: 200, useMapMargin: true });

        // A press on a pin: the same, but the map stays as near as it was.
        act(() => pins.get('40,72')!());
        await waitFor(() => expect(setCenter).toHaveBeenLastCalledWith([40, 72], undefined, { duration: 200, useMapMargin: true }));
    });

    it('a wide map stays where it is: the card takes a corner', async () => {
        layout(900, 352);
        fireEvent.click(await openMap());
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
        expect(setDefaultMargin).not.toHaveBeenCalled();
        expect(setCenter.mock.calls).toEqual([[[40.1, 72.1], 14, { duration: 200 }]]);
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
    mockLoadYandexMaps.mockRejectedValueOnce(new Error('no key'));
    render(<MapPageClient />);
    fireEvent.click(await screen.findByRole('button', { name: /^Business, Branch One/ }));
    expect(await screen.findByTestId('map-provider-unavailable')).toBeTruthy();
    const card = screen.getByTestId('map-branch-card');
    expect(card.className).toContain('z-20');
    expect(within(card).getByRole('link', { name: 'Записаться' }).getAttribute('href')).toBe('/b/test-biz?branch=branch-1');
});

it('encodes a business path separately from branch query identity', () => {
    expect(branchBookingHref('business / test', 'branch&x=1')).toBe('/b/business%20%2F%20test?branch=branch%26x%3D1');
});
