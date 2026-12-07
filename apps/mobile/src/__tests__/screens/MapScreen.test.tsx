import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { BackHandler, Linking } from 'react-native';
import * as Location from 'expo-location';
import { useNetworkState } from 'expo-network';

import { apiRequest } from '../../lib/api';
import MapScreen from '../../screens/MapScreen';
import { BRANCH_MAP_SOURCE, type BranchMapCommand } from '../../screens/map/branchMapBridge';
import { createTestQueryClient } from '../testQueryClient';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => {
    const React = require('react');
    return {
        useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
        // The screen is focused for the whole test.
        useFocusEffect: (effect: () => void | (() => void)) => React.useEffect(effect, [effect]),
    };
});

const mockShowToast = jest.fn();
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));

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
        businessCoverUrl: 'https://cdn.example/cover.jpg',
    },
    {
        id: 'br-2', businessId: 'biz-2', businessName: 'Nail Room', businessSlug: 'nail-room', branchName: 'Юг',
        address: null, lat: 40.5, lon: 72.8, categoryId: 'cat-nails', categoryName: 'Ногти',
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

const ORIGINAL_KEY = process.env.EXPO_PUBLIC_YANDEX_MAPS_API_KEY;

beforeEach(() => {
    jest.clearAllMocks();
    process.env.EXPO_PUBLIC_YANDEX_MAPS_API_KEY = 'test-key';
    api.mockImplementation(async (endpoint: string) => (endpoint === '/branches/map' ? { ok: true, data: BRANCHES } : { ok: true }));
    jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
});

afterEach(() => {
    (useNetworkState as jest.Mock).mockReturnValue({ isConnected: true, isInternetReachable: true, type: 'WIFI' });
    jest.restoreAllMocks();
});

afterAll(() => {
    process.env.EXPO_PUBLIC_YANDEX_MAPS_API_KEY = ORIGINAL_KEY;
});

describe('MapScreen', () => {
    test('a local Yandex page, not the website: markers of branches with coordinates once it is ready', async () => {
        renderScreen();
        const webView = await screen.findByTestId('mobile-map-webview', {}, { timeout: 5000 });
        expect(webView.props.source.html).toContain('"apiKey":"test-key"');
        expect(webView.props.source.html).toContain('api-maps.yandex.ru/2.1');
        expect(webView.props.source.baseUrl).toBe('https://kezek.vercel.app/');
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

    test('a marker tap opens the native card; its buttons book the branch, open the salon and the route', async () => {
        const webView = await readyMap();
        act(() => { webView.props.onMessage(post({ type: 'select', id: 'br-1' })); });

        expect(screen.getByTestId('map-branch-card')).toBeTruthy();
        expect(screen.getByText('Low Fade')).toBeTruthy();
        expect(screen.getByText('Центр')).toBeTruthy();
        expect(screen.getByText('Ош, Ленина 1')).toBeTruthy();
        expect(screen.getByTestId('map-card-category')).toBeTruthy();
        // The salon cover tops the card when the salon has one.
        expect(screen.getByTestId('map-card-cover-image', { includeHiddenElements: true }).props.source).toEqual({ uri: 'https://cdn.example/cover.jpg' });

        fireEvent.press(screen.getByTestId('map-card-book'));
        expect(mockNavigate).toHaveBeenCalledWith('Booking', { slug: 'low-fade', branch: 'br-1', previewName: 'Low Fade' });
        fireEvent.press(screen.getByTestId('map-card-business'));
        expect(mockNavigate).toHaveBeenCalledWith('Business', { slug: 'low-fade', previewName: 'Low Fade' });
        fireEvent.press(screen.getByTestId('map-card-route'));
        expect(Linking.openURL).toHaveBeenCalledWith(expect.stringContaining('40.513%2C72.816'));
    });

    test('a salon without a public page shows no booking buttons', async () => {
        const webView = await readyMap();
        act(() => { webView.props.onMessage(post({ type: 'select', id: 'br-3' })); });
        expect(screen.getByText('Онлайн-запись в этот салон пока недоступна')).toBeTruthy();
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

    test('no salons with coordinates: an empty state that leads to the list', async () => {
        api.mockImplementation(async () => ({ ok: true, data: [BRANCHES[3]] }));
        renderScreen();
        expect(await screen.findByText('На карте пока нет салонов', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('mobile-map-webview')).toBeNull();
        fireEvent.press(screen.getByTestId('map-to-home'));
        expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Home' });
    });

    test('a failed list is an error with retry, never an empty map', async () => {
        api.mockRejectedValueOnce(new Error('500'));
        renderScreen();
        expect(await screen.findByTestId('map-list-error-retry', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Не удалось загрузить салоны')).toBeTruthy();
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

    test('without a map key anywhere the map says it is unavailable', async () => {
        process.env.EXPO_PUBLIC_YANDEX_MAPS_API_KEY = '';
        api.mockImplementation(async (endpoint: string) => (endpoint === '/public/maps-config'
            ? { ok: true, data: { yandexMapsApiKey: null } }
            : { ok: true, data: BRANCHES }));
        renderScreen();
        expect(await screen.findByText('Карта недоступна', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('mobile-map-webview')).toBeNull();
        // The list still works without a map.
        fireEvent.press(screen.getByTestId('map-show-list'));
        expect(await screen.findByTestId('map-list-row-br-1', {}, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByTestId('map-list-row-br-1'));
        expect(screen.getByTestId('map-card-book')).toBeTruthy();
        expect(screen.queryByTestId('map-card-show-on-map')).toBeNull();
    });

    test('the website key is used when the build has none', async () => {
        process.env.EXPO_PUBLIC_YANDEX_MAPS_API_KEY = '';
        api.mockImplementation(async (endpoint: string) => (endpoint === '/public/maps-config'
            ? { ok: true, data: { yandexMapsApiKey: 'site-key' } }
            : { ok: true, data: BRANCHES }));
        renderScreen();
        const webView = await screen.findByTestId('mobile-map-webview', {}, { timeout: 5000 });
        expect(webView.props.source.html).toContain('"apiKey":"site-key"');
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
        expect(screen.getByText('Парикмахерские · Центр · Ош, Ленина 1')).toBeTruthy();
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
        expect(mockNavigate).toHaveBeenCalledWith('Booking', { slug: 'low-fade', branch: 'br-1', previewName: 'Low Fade' });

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
        expect(screen.getByText('350 м')).toBeTruthy();
        expect(screen.getByText('1,2 км')).toBeTruthy();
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
        expect(await screen.findByText('Не удалось найти ближайшие салоны. Попробуйте позже.')).toBeTruthy();
        expect(rowOrder()).toEqual(['br-1', 'br-2', 'br-3']);

        answer = async () => ({ ok: true, data: [] });
        fireEvent.press(screen.getByTestId('map-nearby'));
        expect(await screen.findByText('В радиусе 20 км салонов не найдено.')).toBeTruthy();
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
