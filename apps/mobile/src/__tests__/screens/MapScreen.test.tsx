import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { BackHandler, Linking, StyleSheet } from 'react-native';
import * as Location from 'expo-location';
import { useNetworkState } from 'expo-network';
import { addCalendarDays, homeToday } from '@shared-client/homePlates';

import { apiRequest } from '../../lib/api';
import { MAP_CREDITS_HEIGHT } from '../../lib/maps/mapPage';
import { createTranslate } from '../../i18n';
import MapScreen, { mapBranchA11yLabel } from '../../screens/MapScreen';
import { branchAvailabilityMap, mapBusinessChunks } from '../../screens/map/mapAvailability';
import { BRANCH_MAP_SOURCE, type BranchMapCommand } from '../../screens/map/branchMapBridge';
import { createTestQueryClient } from '../testQueryClient';

const mockNavigate = jest.fn();
let mockFocused = true;
jest.mock('@react-navigation/native', () => {
    const React = require('react');
    return {
        useNavigation: () => ({ navigate: mockNavigate, popTo: mockNavigate, goBack: jest.fn(), isFocused: () => mockFocused }),
        // The screen is focused for the whole test.
        useFocusEffect: (effect: () => void | (() => void)) => React.useEffect(effect, [effect]),
    };
});

const mockShowToast = jest.fn();
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));

let mockAudience: 'women' | 'men' | null = null;
const mockChooseAudience = jest.fn();
jest.mock('../../contexts/AudienceContext', () => ({
    useAudience: () => ({ audience: mockAudience, choose: mockChooseAudience, saveFailed: false, ready: true }),
}));

const mockInject = jest.fn();
jest.mock('react-native-webview', () => {
    const React = require('react');
    const { View } = require('react-native');
    const WebView = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
        React.useImperativeHandle(ref, () => ({ injectJavaScript: mockInject, reload: jest.fn(), stopLoading: jest.fn() }));
        return React.createElement(View, props);
    });
    return { WebView };
});

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

// The first test loads the whole screen module graph; CI runs in band on Linux.
jest.setTimeout(20000);

const BRANCHES = [
    {
        id: 'br-1', businessId: 'biz-1', businessName: 'Low Fade', businessSlug: 'low-fade', branchName: 'Центр',
        address: 'Ош, Ленина 1', lat: 40.513, lon: 72.816, categoryId: 'cat-hair', categoryName: 'Парикмахерские',
        businessCoverUrl: 'https://cdn.example/cover.jpg', businessLogoUrl: 'https://cdn.example/logo.png', reviewAvg: 4.8, reviewCount: 21,
    },
    {
        id: 'br-2', businessId: 'biz-2', businessName: 'Nail Room', businessSlug: 'nail-room', branchName: 'Юг',
        address: null, lat: 40.5, lon: 72.8, categoryId: 'cat-nails', categoryName: 'Ногти',
        businessLogoUrl: 'https://cdn.example/nails-logo.png', reviewAvg: null, reviewCount: 1,
    },
    {
        id: 'br-3', businessId: 'biz-3', businessName: 'Без страницы', businessSlug: null, branchName: 'Север',
        address: 'Ош, Масалиева 5', lat: 40.53, lon: 72.79, categoryId: 'cat-hair', categoryName: 'Парикмахерские',
    },
    // No coordinates: never on the map.
    {
        id: 'br-4', businessId: 'biz-4', businessName: 'Нигде', businessSlug: 'nowhere', branchName: 'X',
        address: null, lat: null, lon: null, categoryId: 'cat-spa', categoryName: 'Спа',
    },
];

const post = (body: Record<string, unknown>) => ({ nativeEvent: { data: JSON.stringify({ source: BRANCH_MAP_SOURCE, ...body }) } });

/** The commands the screen injected into the page, parsed back. */
function sentCommands(): BranchMapCommand[] {
    return mockInject.mock.calls.map(([script]: [string]) => {
        const literal = script.match(/run\(("(?:[^"\\]|\\.)*")\)/)?.[1] ?? '""';
        return JSON.parse(JSON.parse(literal));
    });
}
const lastMarkers = () => {
    const sets = sentCommands().filter((c) => c.type === 'setBranches');
    const last = sets[sets.length - 1];
    return last && last.type === 'setBranches' ? last.branches.map((b) => b.id) : null;
};

function renderScreen() {
    return render(<QueryClientProvider client={createTestQueryClient()}><MapScreen /></QueryClientProvider>);
}

async function readyMap() {
    renderScreen();
    const webView = await screen.findByTestId('mobile-map-webview', {}, { timeout: 5000 });
    act(() => { webView.props.onMessage(post({ type: 'ready' })); });
    await waitFor(() => expect(lastMarkers()).not.toBeNull());
    return webView;
}

beforeEach(() => {
    jest.clearAllMocks();
    mockAudience = null;
    mockFocused = true;
    api.mockImplementation(async (endpoint: string) => (endpoint === '/branches/map' ? { ok: true, data: BRANCHES } : { ok: true }));
    jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
});

afterEach(() => {
    (useNetworkState as jest.Mock).mockReturnValue({ isConnected: true, isInternetReachable: true, type: 'WIFI' });
    jest.restoreAllMocks();
});

describe('MapScreen', () => {
    test('a page of the app, not of the website: markers of branches with coordinates once it is ready', async () => {
        renderScreen();
        const webView = await screen.findByTestId('mobile-map-webview', {}, { timeout: 5000 });
        expect(webView.props.source.html).toContain('"library":"https://kelchi.kg/vendor/maplibre-gl/');
        expect(webView.props.source.html).toContain('https://tiles.openfreemap.org/planet');
        expect(webView.props.source.baseUrl).toBe('https://kelchi.kg/');
        expect(webView.props.source.uri).toBeUndefined();
        expect(screen.getByText('Загружаем карту…')).toBeTruthy();
        expect(mockInject).not.toHaveBeenCalled();

        act(() => { webView.props.onMessage(post({ type: 'ready' })); });
        await waitFor(() => expect(lastMarkers()).toEqual(['br-1', 'br-2', 'br-3']));
        expect(screen.queryByText('Загружаем карту…')).toBeNull();
        expect(api).toHaveBeenCalledWith('/branches/map');
    });

    test('category chips from the data filter the markers', async () => {
        await readyMap();
        expect(screen.getByTestId('map-category-__all__')).toBeTruthy();
        expect(screen.getByText('Все')).toBeTruthy();
        expect(screen.queryByTestId('map-category-cat-spa')).toBeNull();

        fireEvent.press(screen.getByTestId('map-category-cat-hair'));
        await waitFor(() => expect(lastMarkers()).toEqual(['br-1', 'br-3']));
        fireEvent.press(screen.getByTestId('map-category-__all__'));
        await waitFor(() => expect(lastMarkers()).toEqual(['br-1', 'br-2', 'br-3']));
    });

    test('the card and the locate button leave in sight the line that names who the map is from (B-087)', async () => {
        const webView = await readyMap();
        const map = () => StyleSheet.flatten(screen.getByTestId('mobile-map-webview').props.containerStyle);
        const locate = () => StyleSheet.flatten(screen.getByTestId('map-locate-place').props.style).bottom;
        expect(map()).toEqual({ marginBottom: 0 });
        expect(locate()).toBeGreaterThanOrEqual(MAP_CREDITS_HEIGHT);

        act(() => { webView.props.onMessage(post({ type: 'select', id: 'br-1' })); });
        fireEvent(screen.getByTestId('map-branch-card'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 320 } } });
        expect(map()).toEqual({ marginBottom: 320 });
        expect(locate()).toBeGreaterThanOrEqual(320 + MAP_CREDITS_HEIGHT);

        fireEvent.press(screen.getByTestId('map-card-close'));
        expect(map()).toEqual({ marginBottom: 0 });
    });

    test('a marker tap opens the native card; «Записаться» opens the salon page on the branch, «Маршрут» the route', async () => {
        const webView = await readyMap();
        act(() => { webView.props.onMessage(post({ type: 'select', id: 'br-1' })); });

        expect(screen.getByTestId('map-branch-card')).toBeTruthy();
        expect(screen.getByText('Low Fade')).toBeTruthy();
        // W6: «★ 4.8 · Центр» under the name, as the website's card.
        expect(screen.getByText('★ 4.8 · Центр')).toBeTruthy();
        // The address line is in the card's label (the row itself is hidden from screen readers).
        expect(screen.getByText('Ош, Ленина 1', { includeHiddenElements: true })).toBeTruthy();
        expect(screen.getByLabelText('Low Fade, Центр, Оценка 4.8 из 5, 21 отзыв, Ош, Ленина 1')).toBeTruthy();
        // Direction C: no indigo category badge, the 48 thumb next to the name.
        expect(screen.queryByTestId('map-card-category')).toBeNull();
        expect(screen.getByTestId('map-card-thumb', { includeHiddenElements: true })).toBeTruthy();
        // The salon cover tops the card when the salon has one.
        expect(screen.getByTestId('map-card-cover-image', { includeHiddenElements: true }).props.source).toEqual({ uri: 'https://cdn.example/cover.jpg' });

        // The photo and the name open the salon too: people tap them first.
        for (const part of ['map-card-book', 'map-card-open', 'map-card-open-cover']) {
            mockNavigate.mockClear();
            fireEvent.press(screen.getByTestId(part, { includeHiddenElements: true }));
            expect(mockNavigate).toHaveBeenCalledWith('Business', { slug: 'low-fade', branch: 'br-1', previewName: 'Low Fade' });
        }
        expect(screen.queryByTestId('map-card-business')).toBeNull();
        fireEvent.press(screen.getByTestId('map-card-route'));
        expect(Linking.openURL).toHaveBeenCalledWith(expect.stringContaining('40.513%2C72.816'));
    });

    test('nothing for the chosen side: the header and the map stay, and all salons are one tap away', async () => {
        mockAudience = 'women';
        api.mockImplementation(async (endpoint: string) => (endpoint.startsWith('/branches/map') ? { ok: true, data: [] } : { ok: true }));
        renderScreen();
        const empty = await screen.findByTestId('map-empty-side', {}, { timeout: 5000 });
        expect(within(empty).getByText('Для женщин здесь пока ничего нет')).toBeTruthy();
        expect(screen.getByTestId('mobile-map-webview')).toBeTruthy();
        expect(screen.getByText('Список')).toBeTruthy();
        fireEvent.press(within(empty).getByTestId('audience-empty-show-all'));
        expect(mockChooseAudience).toHaveBeenCalledWith(null);
        fireEvent.press(within(empty).getByText('Показать услуги для мужчин'));
        expect(mockChooseAudience).toHaveBeenLastCalledWith('men');
    });

    test('a salon without a public page shows no booking buttons', async () => {
        const webView = await readyMap();
        act(() => { webView.props.onMessage(post({ type: 'select', id: 'br-3' })); });
        expect(screen.getByText('Онлайн-запись здесь пока недоступна')).toBeTruthy();
        // Without a cover there is no empty frame.
        expect(screen.queryByTestId('map-card-cover', { includeHiddenElements: true })).toBeNull();
        expect(screen.queryByTestId('map-card-book')).toBeNull();
        expect(screen.queryByTestId('map-card-business')).toBeNull();
        expect(screen.getByTestId('map-card-route')).toBeTruthy();
    });

    test('Android back, the close button and a map tap close the card first', async () => {
        const listeners: (() => boolean | null | undefined)[] = [];
        jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
            listeners.push(handler);
            return { remove: () => undefined };
        });
        const webView = await readyMap();
        const back = () => listeners[listeners.length - 1]();

        act(() => { webView.props.onMessage(post({ type: 'select', id: 'br-1' })); });
        let handled: boolean | null | undefined;
        act(() => { handled = back(); });
        expect(handled).toBe(true);
        expect(screen.queryByTestId('map-branch-card')).toBeNull();
        expect(sentCommands()).toContainEqual({ type: 'select', id: null });
        // With no card, back leaves the screen.
        expect(back()).toBe(false);

        act(() => { webView.props.onMessage(post({ type: 'select', id: 'br-2' })); });
        fireEvent.press(screen.getByTestId('map-card-close'));
        expect(screen.queryByTestId('map-branch-card')).toBeNull();

        act(() => { webView.props.onMessage(post({ type: 'select', id: 'br-2' })); });
        act(() => { webView.props.onMessage(post({ type: 'mapTap' })); });
        expect(screen.queryByTestId('map-branch-card')).toBeNull();
    });

    test('a filter that hides the chosen salon closes its card', async () => {
        const webView = await readyMap();
        act(() => { webView.props.onMessage(post({ type: 'select', id: 'br-2' })); });
        fireEvent.press(screen.getByTestId('map-category-cat-hair'));
        await waitFor(() => expect(screen.queryByTestId('map-branch-card')).toBeNull());
    });

    test('my location: granted centres the map on the phone, refused shows a toast and keeps the map', async () => {
        await readyMap();
        fireEvent.press(screen.getByTestId('map-locate'));
        await waitFor(() => expect(sentCommands()).toContainEqual({ type: 'showUser', lat: 42.8746, lon: 74.5698 }));

        (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({ status: 'denied', granted: false, canAskAgain: true });
        fireEvent.press(screen.getByTestId('map-locate'));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Нет доступа к геолокации — карта работает и без неё', 'info'));
        expect(screen.getByTestId('mobile-map-webview')).toBeTruthy();
    });

    test('my location: where the phone was a moment ago answers without looking for it again', async () => {
        jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce({ coords: { latitude: 40.52, longitude: 72.8 } } as never);
        await readyMap();
        fireEvent.press(screen.getByTestId('map-locate'));
        await waitFor(() => expect(sentCommands()).toContainEqual({ type: 'showUser', lat: 40.52, lon: 72.8 }));
        expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
    });

    test('my location: a failure is said on the map, not over the screen the person has gone to', async () => {
        await readyMap();
        jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
        jest.mocked(Location.getCurrentPositionAsync).mockRejectedValueOnce(new Error('off'));
        fireEvent.press(screen.getByTestId('map-locate'));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Не удалось определить ваше местоположение', 'warning'));

        mockShowToast.mockClear();
        jest.mocked(Location.getCurrentPositionAsync).mockRejectedValueOnce(new Error('off'));
        mockFocused = false;
        fireEvent.press(screen.getByTestId('map-locate'));
        await waitFor(() => expect(Location.getCurrentPositionAsync).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.getByTestId('map-locate').props.accessibilityState).toEqual(expect.objectContaining({ busy: false })));
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    test('no salons with coordinates: an empty state that leads to the list', async () => {
        api.mockImplementation(async () => ({ ok: true, data: [BRANCHES[3]] }));
        renderScreen();
        expect(await screen.findByText('На карте пока пусто', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('mobile-map-webview')).toBeNull();
        fireEvent.press(screen.getByTestId('map-to-home'));
        expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Home' });
    });

    test('a failed list is an error with retry, never an empty map', async () => {
        let broken = true;
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint !== '/branches/map') return { ok: true };
            if (broken) { broken = false; throw new Error('500'); }
            return { ok: true, data: BRANCHES };
        });
        renderScreen();
        expect(await screen.findByTestId('map-list-error-retry', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Не удалось загрузить каталог')).toBeTruthy();
        fireEvent.press(screen.getByText('Повторить'));
        expect(await screen.findByTestId('mobile-map-webview', {}, { timeout: 5000 })).toBeTruthy();
        expect(api.mock.calls.filter(([endpoint]) => endpoint === '/branches/map')).toHaveLength(2);
    });

    test('a map script that failed is an error; retry loads a fresh page', async () => {
        renderScreen();
        const webView = await screen.findByTestId('mobile-map-webview', {}, { timeout: 5000 });
        act(() => { webView.props.onMessage(post({ type: 'error', reason: 'script' })); });
        expect(screen.getByTestId('map-page-error-retry')).toBeTruthy();
        expect(screen.getByText('Не удалось загрузить карту')).toBeTruthy();
        fireEvent.press(screen.getByText('Повторить'));
        expect(screen.getByTestId('mobile-map-webview')).toBeTruthy();
        expect(screen.getByText('Загружаем карту…')).toBeTruthy();
    });

    test('offline: an error state instead of a blank map', async () => {
        (useNetworkState as jest.Mock).mockReturnValue({ isConnected: false, isInternetReachable: false, type: 'NONE' });
        renderScreen();
        expect(await screen.findByTestId('map-offline-retry', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Нет подключения к интернету')).toBeTruthy();
        expect(screen.queryByTestId('mobile-map-webview')).toBeNull();
    });

    test('on a phone that cannot draw the map the list still works', async () => {
        renderScreen();
        const webView = await screen.findByTestId('mobile-map-webview', {}, { timeout: 5000 });
        act(() => { webView.props.onMessage(post({ type: 'error', reason: 'init' })); });
        expect(screen.queryByTestId('mobile-map-webview')).toBeNull();
        fireEvent.press(screen.getByTestId('map-view-list'));
        expect(await screen.findByTestId('map-list-row-br-1', {}, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByTestId('map-list-row-br-1'));
        expect(screen.getByTestId('map-card-book')).toBeTruthy();
        expect(screen.queryByTestId('map-card-show-on-map')).toBeNull();
    });

    test('the website may send an installed app to other data of the town; one that does not answer changes nothing', async () => {
        const answer = async (config: () => unknown) => {
            api.mockImplementation(async (endpoint: string) => (endpoint === '/public/maps-config?library=6.23.1' ? config() : { ok: true, data: BRANCHES }));
            const { unmount } = renderScreen();
            const { html } = (await screen.findByTestId('mobile-map-webview', {}, { timeout: 5000 })).props.source;
            unmount();
            return html;
        };
        expect(await answer(() => ({ ok: true, data: { tilesUrl: 'https://map.example/planet' } }))).toContain('https://map.example/planet');
        expect(await answer(() => { throw new Error('offline'); })).toContain('https://tiles.openfreemap.org/planet');
    });

    /* ===== the list and «Рядом со мной» ===== */

    const NEARBY = [
        { ...BRANCHES[1], distanceKm: 0.347 },
        { ...BRANCHES[0], distanceKm: 1.234 },
    ];
    const rowOrder = () => screen.getAllByTestId(/^map-list-row-/).map((node) => node.props.testID.replace('map-list-row-', ''));

    async function openList() {
        await readyMap();
        fireEvent.press(screen.getByTestId('map-view-list'));
        await screen.findByTestId('map-list-rows');
    }

    test('«Список» shows a row per salon; the chips filter it too', async () => {
        await openList();
        expect(rowOrder()).toEqual(['br-1', 'br-2', 'br-3']);
        expect(screen.getByText('★ 4.8 · Центр · Ош, Ленина 1')).toBeTruthy();
        // Under three reviews: «Новый салон», as home rows; the logo fills the thumb without a cover.
        expect(screen.getByText('Новое · Юг')).toBeTruthy();
        expect(screen.getByTestId('map-list-row-br-2-thumb-logo', { includeHiddenElements: true }).props.source).toEqual({ uri: 'https://cdn.example/nails-logo.png' });
        fireEvent.press(screen.getByTestId('map-category-cat-nails'));
        expect(rowOrder()).toEqual(['br-2']);
        // The map behind the list got the same filter.
        await waitFor(() => expect(lastMarkers()).toEqual(['br-2']));
    });

    test('a row opens the card actions; «Показать на карте» returns to the map on that salon', async () => {
        await openList();
        fireEvent.press(screen.getByTestId('map-list-row-br-1'));
        expect(screen.getByTestId('map-branch-card')).toBeTruthy();
        fireEvent.press(screen.getByTestId('map-card-book'));
        expect(mockNavigate).toHaveBeenCalledWith('Business', { slug: 'low-fade', branch: 'br-1', previewName: 'Low Fade' });

        fireEvent.press(screen.getByTestId('map-card-show-on-map'));
        expect(screen.queryByTestId('map-list')).toBeNull();
        expect(sentCommands()).toContainEqual({ type: 'select', id: 'br-1', focus: true });
        expect(screen.getByTestId('map-branch-card')).toBeTruthy();
        expect(screen.queryByTestId('map-card-show-on-map')).toBeNull();
    });

    test('«Рядом со мной» sorts the list by distance, shows it and centres the map on the phone', async () => {
        api.mockImplementation(async (endpoint: string) => (endpoint.startsWith('/branches/nearby')
            ? { ok: true, data: NEARBY }
            : { ok: true, data: BRANCHES }));
        await openList();
        fireEvent.press(screen.getByTestId('map-nearby'));

        await waitFor(() => expect(rowOrder()).toEqual(['br-2', 'br-1', 'br-3']));
        expect(api).toHaveBeenCalledWith('/branches/nearby?lat=42.8746&lon=74.5698&limit=50');
        expect(screen.getByText('Новое · Юг · 350 м')).toBeTruthy();
        expect(screen.getByText('★ 4.8 · Центр · Ош, Ленина 1 · 1,2 км')).toBeTruthy();
        expect(screen.getByText('Сначала ближайшие к вам')).toBeTruthy();
        expect(sentCommands()).toContainEqual({ type: 'showUser', lat: 42.8746, lon: 74.5698 });
    });

    test('without permission the list keeps its order and says how to enable it', async () => {
        jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined as never);
        (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({ status: 'denied', granted: false, canAskAgain: false });
        await openList();
        fireEvent.press(screen.getByTestId('map-nearby'));
        expect(await screen.findByText(/Разрешите доступ к геолокации/)).toBeTruthy();
        expect(rowOrder()).toEqual(['br-1', 'br-2', 'br-3']);
        expect(mockShowToast).not.toHaveBeenCalled();
        expect(api.mock.calls.some(([endpoint]) => endpoint.startsWith('/branches/nearby'))).toBe(false);
        fireEvent.press(screen.getByTestId('map-open-settings'));
        expect(Linking.openSettings).toHaveBeenCalled();
    });

    test('a failed or empty nearby search keeps the list and says so', async () => {
        let answer: () => Promise<unknown> = async () => { throw new Error('500'); };
        api.mockImplementation(async (endpoint: string) => (endpoint.startsWith('/branches/nearby') ? answer() : { ok: true, data: BRANCHES }));
        await openList();
        fireEvent.press(screen.getByTestId('map-nearby'));
        expect(await screen.findByText('Не удалось найти ближайшие заведения. Попробуйте позже.')).toBeTruthy();
        expect(rowOrder()).toEqual(['br-1', 'br-2', 'br-3']);

        answer = async () => ({ ok: true, data: [] });
        fireEvent.press(screen.getByTestId('map-nearby'));
        expect(await screen.findByText('В радиусе 20 км ничего не найдено.')).toBeTruthy();
        expect(rowOrder()).toEqual(['br-1', 'br-2', 'br-3']);
    });

    test('the map locate button also finds the nearest salons for the list', async () => {
        api.mockImplementation(async (endpoint: string) => (endpoint.startsWith('/branches/nearby')
            ? { ok: true, data: NEARBY }
            : { ok: true, data: BRANCHES }));
        await readyMap();
        fireEvent.press(screen.getByTestId('map-locate'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/branches/nearby?lat=42.8746&lon=74.5698&limit=50'));
        fireEvent.press(screen.getByTestId('map-view-list'));
        await waitFor(() => expect(rowOrder()).toEqual(['br-2', 'br-1', 'br-3']));
    });
});

/* ===== direction C §5.8: the nearest block from package S3 on the card, the rows and the pins ===== */

describe('MapScreen — free time from S3 (M6)', () => {
    const today = homeToday();
    /** 14:00 in Asia/Bishkek (UTC+6) on `day`. */
    const at14 = (day: string) => `${day}T08:00:00Z`;
    const AVAILABILITY = {
        day: today,
        generatedAt: `${today}T03:00:00Z`,
        businesses: [
            {
                bizId: 'biz-1', tz: 'Asia/Bishkek', hasPromotion: true,
                nearest: { branchId: 'br-1', day: today, startAt: at14(today) },
                branches: [{ branchId: 'br-1', status: 'ok', nearest: { day: today, startAt: at14(today) } }],
            },
            {
                bizId: 'biz-2', tz: 'Asia/Bishkek', hasPromotion: false,
                nearest: { branchId: 'br-2', day: addCalendarDays(today, 1), startAt: at14(addCalendarDays(today, 1)) },
                branches: [{ branchId: 'br-2', status: 'ok', nearest: { day: addCalendarDays(today, 1), startAt: at14(addCalendarDays(today, 1)) } }],
            },
            { bizId: 'biz-3', tz: 'Asia/Bishkek', hasPromotion: false, nearest: null, branches: [{ branchId: 'br-3', status: 'ok', nearest: null }] },
        ],
    };

    function withAvailability(answer: () => Promise<unknown>) {
        api.mockImplementation(async (endpoint: string) => (endpoint.startsWith('/public/availability')
            ? answer()
            : { ok: true, data: BRANCHES }));
    }

    test('one S3 request for the businesses on the map, today, without the Authorization header', async () => {
        withAvailability(async () => ({ ok: true, data: AVAILABILITY }));
        await readyMap();
        await waitFor(() => expect(api.mock.calls.some(([endpoint]) => endpoint.startsWith('/public/availability'))).toBe(true));
        const call = api.mock.calls.find(([endpoint]) => endpoint.startsWith('/public/availability'))!;
        expect(call[0]).toBe(`/public/availability?day=${today}&biz=biz-1%2Cbiz-2%2Cbiz-3`);
        expect(call[1]).toEqual({ skipAuth: true });
    });

    test('pins of branches free today get the violet core; the map does not refit when only the dots arrive', async () => {
        let release: (value: unknown) => void = () => undefined;
        withAvailability(() => new Promise((resolve) => { release = resolve; }));
        await readyMap();
        act(() => { release({ ok: true, data: AVAILABILITY }); });
        await waitFor(() => {
            const sets = sentCommands().filter((c) => c.type === 'setBranches');
            const last = sets[sets.length - 1];
            expect(last.type === 'setBranches' && last.branches.find((b) => b.id === 'br-1')?.free).toBe(true);
        });
        const sets = sentCommands().filter((c): c is Extract<BranchMapCommand, { type: 'setBranches' }> => c.type === 'setBranches');
        const last = sets[sets.length - 1];
        expect(last.branches.find((b) => b.id === 'br-2')?.free).toBeUndefined();
        expect(last.fit).toBe(false);
        expect(sets[0].fit).toBe(true);
    });

    test('the card shows the branch nearest time and «Акция»; tomorrow and nothing in 14 days read as on home', async () => {
        withAvailability(async () => ({ ok: true, data: AVAILABILITY }));
        const webView = await readyMap();
        await waitFor(() => expect(sentCommands().some((c) => c.type === 'setBranches' && c.branches.some((b) => b.free))).toBe(true));

        act(() => { webView.props.onMessage(post({ type: 'select', id: 'br-1' })); });
        expect(screen.getByText('14:00', { includeHiddenElements: true })).toBeTruthy();
        expect(screen.getByText('сегодня', { includeHiddenElements: true })).toBeTruthy();
        expect(screen.getByTestId('map-card-promo')).toBeTruthy();
        expect(screen.getByLabelText('Low Fade, Центр, Оценка 4.8 из 5, 21 отзыв, Ош, Ленина 1, Акция, ближайшее время сегодня 14:00')).toBeTruthy();

        act(() => { webView.props.onMessage(post({ type: 'select', id: 'br-2' })); });
        expect(screen.getByText('завтра', { includeHiddenElements: true })).toBeTruthy();
        expect(screen.queryByTestId('map-card-promo')).toBeNull();

        act(() => { webView.props.onMessage(post({ type: 'select', id: 'br-3' })); });
        expect(screen.getByText('Нет мест на 2 недели', { includeHiddenElements: true })).toBeTruthy();
    });

    test('list rows carry the nearest block and a composed label', async () => {
        withAvailability(async () => ({ ok: true, data: AVAILABILITY }));
        await readyMap();
        fireEvent.press(screen.getByTestId('map-view-list'));
        await screen.findByTestId('map-list-rows');
        await waitFor(() => expect(screen.getByTestId('map-list-row-br-1-nearest', { includeHiddenElements: true })).toBeTruthy());
        expect(screen.getByTestId('map-list-row-br-1-promo')).toBeTruthy();
        expect(screen.getByTestId('map-list-row-br-1').props.accessibilityLabel).toBe('Low Fade, Центр, Оценка 4.8 из 5, 21 отзыв, Ош, Ленина 1, Акция, ближайшее время сегодня 14:00');
        expect(screen.getByTestId('map-list-row-br-3').props.accessibilityLabel).toBe('Без страницы, Север, Новый: пока меньше трёх отзывов, Ош, Масалиева 5, Нет мест на 2\u00a0недели');
    });

    test('S3 failing: no nearest blocks, no dots, the map, list and card still work', async () => {
        withAvailability(async () => { throw new Error('503'); });
        const webView = await readyMap();
        await waitFor(() => expect(api.mock.calls.some(([endpoint]) => endpoint.startsWith('/public/availability'))).toBe(true));
        expect(sentCommands().some((c) => c.type === 'setBranches' && c.branches.some((b) => b.free))).toBe(false);
        act(() => { webView.props.onMessage(post({ type: 'select', id: 'br-1' })); });
        expect(screen.queryByTestId('map-card-nearest', { includeHiddenElements: true })).toBeNull();
        expect(screen.getByTestId('map-card-book')).toBeTruthy();
        fireEvent.press(screen.getByTestId('map-view-list'));
        expect(await screen.findByTestId('map-list-row-br-1')).toBeTruthy();
        expect(screen.queryByTestId('map-list-row-br-1-nearest', { includeHiddenElements: true })).toBeNull();
        expect(screen.queryByTestId('map-list-error-retry')).toBeNull();
    });

    test('pure rules: chunks of 20 sorted business ids; failed branches are left out', () => {
        const many = Array.from({ length: 23 }, (_, i) => ({ ...BRANCHES[0], id: `b${i}`, businessId: `biz-${String(i).padStart(2, '0')}` })) as Parameters<typeof mapBusinessChunks>[0][number][];
        const chunks = mapBusinessChunks([...many, many[0]]);
        expect(chunks.map((chunk) => chunk.length)).toEqual([20, 3]);
        expect(chunks[0][0]).toBe('biz-00');

        const map = branchAvailabilityMap([{
            day: today, generatedAt: '', businesses: [{
                bizId: 'x', tz: 'Asia/Bishkek', hasPromotion: false, nearest: null,
                branches: [{ branchId: 'ok', status: 'ok', nearest: null }, { branchId: 'down', status: 'unavailable' }],
            }],
        }, undefined], today);
        expect(map.get('ok')).toEqual({ nearest: { kind: 'none' }, hasPromotion: false, freeToday: false });
        expect(map.has('down')).toBe(false);
        // R12: a newer server flags each branch; the business flag is only the fallback for older servers.
        const perBranch = branchAvailabilityMap([{
            day: today, generatedAt: '', businesses: [{
                bizId: 'x', tz: 'Asia/Bishkek', hasPromotion: true, nearest: null,
                branches: [{ branchId: 'promo', status: 'ok', nearest: null, hasPromotion: true }, { branchId: 'plain', status: 'ok', nearest: null, hasPromotion: false }, { branchId: 'old', status: 'ok', nearest: null }],
            }],
        }], today);
        expect(['promo', 'plain', 'old'].map((id) => perBranch.get(id)?.hasPromotion)).toEqual([true, false, true]);
    });

    test('Kyrgyz: the row label says «жакынкы убакыт бүгүн 14:00» and «2 жумага орун жок»', () => {
        const t = createTranslate('ky');
        const branch = { ...BRANCHES[0], lat: 1, lon: 1 } as Parameters<typeof mapBranchA11yLabel>[0];
        expect(mapBranchA11yLabel(branch, { nearest: { kind: 'time', time: '14:00', dayKind: 'today', day: today }, hasPromotion: false, freeToday: true }, '350 м', t))
            .toBe('Low Fade, Центр, Баа: 5тен 4.8, 21 пикир, Ош, Ленина 1, 350 м, жакынкы убакыт бүгүн 14:00');
        expect(mapBranchA11yLabel(branch, { nearest: { kind: 'none' }, hasPromotion: true, freeToday: false }, null, t))
            .toBe('Low Fade, Центр, Баа: 5тен 4.8, 21 пикир, Ош, Ленина 1, Акция, 2\u00a0жумага орун жок');
    });
});
