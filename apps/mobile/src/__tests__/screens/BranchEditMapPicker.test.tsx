import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { useNetworkState } from 'expo-network';

import { apiRequest } from '../../lib/api';
import type { MapPickerCommand } from '../../screens/manage/catalog/mapPicker/mapPickerBridge';
import { MAP_PICKER_SOURCE } from '../../screens/manage/catalog/mapPicker/mapPickerBridge';
import BranchEditScreen from '../../screens/manage/catalog/BranchEditScreen';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: jest.fn() }) }));
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));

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
const navigation = { navigate: jest.fn(), goBack: jest.fn() };
const props = { navigation, route: { key: 'k', name: 'ManageBranchEdit', params: { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek', branchId: 'b1' } } } as any; // eslint-disable-line @typescript-eslint/no-explicit-any

type Form = { address: string | null; lat: number | null; lon: number | null };
const branch = (form: Partial<Form>) => ({
    branch: {
        id: 'b1', name: 'Центр', address: 'Как ввели', is_active: true, lat: 40.5283, lon: 72.7975, rating_score: null,
        inherit_business_contacts: true, contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null, ...form,
    },
    schedule: [], ratingWeights: null, isSuperAdmin: false, bizSlug: 'low-fade', bizName: 'Low Fade',
    businessContacts: { contact_phone: null, contact_whatsapp: null, contact_email: null, website_url: null },
});
const place = (address: string, over: Record<string, unknown> = {}) => ({ address, name: null, lat: 40.5407, lon: 72.8026, exact: true, ...over });

let client = createTestQueryClient();
/** The form of a branch that is there, or of a new one. */
let isNew = false;
const Page = () => <QueryClientProvider client={client}><BranchEditScreen {...(isNew ? { ...props, route: { ...props.route, params: { ...props.route.params, branchId: undefined } } } : props)} /></QueryClientProvider>;

/** What the address search answers; a test says it before it asks. */
let places: (question: URLSearchParams) => unknown;
const questions = () => api.mock.calls.map(([endpoint]) => endpoint).filter((endpoint) => endpoint.startsWith('/map/places'))
    .map((endpoint) => Object.fromEntries(new URLSearchParams(endpoint.split('?')[1])));
const commands = () => mockInject.mock.calls.map(([script]: [string]): MapPickerCommand => JSON.parse(JSON.parse(script.match(/run\(("(?:[^"\\]|\\.)*")\)/)![1])));
const lastCommand = () => commands()[commands().length - 1];

const webView = () => screen.getByTestId('branch-map-picker-webview');
const tell = (body: Record<string, unknown>) => act(async () => {
    webView().props.onMessage({ nativeEvent: { data: JSON.stringify({ source: MAP_PICKER_SOURCE, ...body }) } });
});
const note = () => screen.getByTestId('map-picker-note').props.children;
const field = () => screen.getByTestId('map-picker-search').props.value;
const type = (words: string) => act(async () => { fireEvent.changeText(screen.getByTestId('map-picker-search'), words); });
const search = (words: string) => act(async () => {
    fireEvent.changeText(screen.getByTestId('map-picker-search'), words);
    fireEvent(screen.getByTestId('map-picker-search'), 'submitEditing');
});
/** The next answer of the address search comes when the test says so. */
const later = () => {
    let come: (found: unknown) => void = () => {};
    const former = places;
    places = () => { places = former; return new Promise((resolve) => { come = resolve; }); };
    return (found: unknown) => act(async () => { come(found); });
};
/** So does the answer of the phone to «where am I». */
const slowPhone = () => {
    let know: (fix: unknown) => void = () => {};
    (Location.getCurrentPositionAsync as jest.Mock).mockReturnValueOnce(new Promise((resolve) => { know = resolve; }));
    return (accuracy: number) => act(async () => { know({ coords: { latitude: 40.61, longitude: 72.91, accuracy } }); });
};
const markOfPage = () => JSON.parse(webView().props.source.html.match(/"mark":(\{[^}]*\}|null)/)![1]);
const fields = () => Object.fromEntries(['address', 'lat', 'lon'].map((name) => [name, screen.getByTestId(`branch-${name}`).props.value]));

async function openForm(form: Partial<Form>) {
    api.mockImplementation(async (endpoint: string) => {
        if (endpoint.startsWith('/map/places')) return { ok: true, data: { places: await places(new URLSearchParams(endpoint.split('?')[1])) } };
        if (endpoint === '/dashboard/branches') return { ok: true, data: { branches: [], branchLimit: 1, canManageBranches: true, businessContacts: branch({}).businessContacts } };
        return endpoint === '/dashboard/branches/b1' ? { ok: true, data: branch(form) } : { ok: true };
    });
    const { rerender } = render(<Page />);
    // The first render of the suite loads the whole screen module graph: give it time.
    await screen.findByTestId('branch-pick-on-map', {}, { timeout: 10000 });
    return rerender;
}
async function openMap() {
    fireEvent.press(screen.getByTestId('branch-pick-on-map'));
    await screen.findByTestId('branch-map-picker-webview', {}, { timeout: 5000 });
}
async function openPicker(form: Partial<Form>) {
    const rerender = await openForm(form);
    await openMap();
    return rerender;
}
async function confirm() {
    fireEvent.press(screen.getByTestId('map-picker-confirm'));
    await waitFor(() => expect(screen.queryByTestId('branch-map-picker')).toBeNull());
    return fields();
}

beforeEach(() => {
    jest.clearAllMocks();
    places = () => [];
    client = createTestQueryClient();
    isNew = false;
});

describe('BranchEditScreen: «Выбрать на карте»', () => {
    test('opens on the marked entrance; a press moves it, the typed address stays and goes back with it', async () => {
        await openPicker({});
        expect(webView().props.source.html).toContain('"mark":{"lat":40.5283,"lon":72.7975}');
        expect(webView().props.source.baseUrl).toBe('https://kelchi.kg/');
        expect(screen.getByText('Загружаем карту…')).toBeTruthy();
        expect(screen.getByTestId('map-picker-address').props.children).toBe('Как ввели');

        await tell({ type: 'ready' });
        expect(screen.queryByText('Загружаем карту…')).toBeNull();
        expect(note()).toBe('Место отмечено. Метку можно перетащить.');
        await tell({ type: 'pick', lat: 40.530001, lon: 72.800002 });
        expect(field()).toBe('Как ввели');
        // The address is typed, so nobody is asked what the map calls the place.
        expect(questions()).toEqual([]);
        expect(await confirm()).toEqual({ address: 'Как ввели', lat: '40.530001', lon: '72.800002' });

        // The new point is saved with the form.
        fireEvent.press(screen.getByTestId('branch-save'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/branches/b1/update', expect.objectContaining({ method: 'POST' })));
        const body = JSON.parse(String(api.mock.calls.find(([endpoint]) => endpoint === '/branches/b1/update')![1]!.body));
        expect(body).toMatchObject({ lat: 40.530001, lon: 72.800002, address: 'Как ввели' });
    });

    test('an empty address is written by the map and follows the mark, also when the map is opened again; corrected words stay', async () => {
        places = (question) => [place(`Ош, у ${question.get('lat')}`)];
        await openPicker({ address: null, lat: null, lon: null });
        await tell({ type: 'ready' });
        expect(questions()).toEqual([]);
        expect(note()).toBe('Нажмите на карту там, где вход.');
        expect(screen.getByTestId('map-picker-confirm')).toBeDisabled();

        await tell({ type: 'pick', lat: 40.5, lon: 72.8 });
        expect(field()).toBe('Ош, у 40.5');
        expect(await confirm()).toMatchObject({ address: 'Ош, у 40.5' });

        fireEvent.press(screen.getByTestId('branch-pick-on-map'));
        await tell({ type: 'ready' });
        await tell({ type: 'pick', lat: 40.6, lon: 72.8 });
        expect(field()).toBe('Ош, у 40.6');
        fireEvent.changeText(screen.getByTestId('map-picker-search'), 'Ош, Навои 5');
        await tell({ type: 'pick', lat: 40.7, lon: 72.8 });
        expect(await confirm()).toEqual({ address: 'Ош, Навои 5', lat: '40.700000', lon: '72.800000' });
    });

    test('a typed address without a mark is looked for at once, near where the map looks; a house gets the mark', async () => {
        places = () => [place('Ош, проспект Абсамата Масалиева, 30')];
        await openPicker({ address: 'ул. Масалиева, д. 30', lat: null, lon: null });
        await tell({ type: 'look', lat: 40.51, lon: 72.8 });
        await tell({ type: 'ready' });
        expect(questions()).toEqual([{ q: 'ул. Масалиева, д. 30', lat: '40.51', lon: '72.8' }]);
        expect(lastCommand()).toEqual({ type: 'mark', lat: 40.5407, lon: 72.8026, zoom: 17 });
        expect(note()).toBe('Нашли: Ош, проспект Абсамата Масалиева, 30. Проверьте, что метка стоит у входа.');
        expect(await confirm()).toEqual({ address: 'ул. Масалиева, д. 30', lat: '40.540700', lon: '72.802600' });
    });

    test('of a house that the map does not know only the street is shown; the mark is put by hand', async () => {
        places = () => [place('Ош, улица Алымбек Датка', { exact: false })];
        await openPicker({ address: null, lat: null, lon: null });
        await tell({ type: 'ready' });
        await search('Ленина 205');
        expect(lastCommand()).toEqual({ type: 'go', lat: 40.5407, lon: 72.8026, zoom: 15 });
        expect(note()).toBe('Нашли: Ош, улица Алымбек Датка. Дома на карте нет, нажмите там, где вход.');
        expect(screen.getByTestId('map-picker-confirm')).toBeDisabled();
        await tell({ type: 'pick', lat: 40.5401, lon: 72.8021 });
        expect(await confirm()).toEqual({ address: 'Ленина 205', lat: '40.540100', lon: '72.802100' });
    });

    test('of several places the person chooses one', async () => {
        places = () => [place('Ош, улица Навои, 5', { name: 'Айпери' }), place('Ош, переулок Навои, 5', { lat: 40.51 })];
        await openPicker({ address: null, lat: null, lon: null });
        await tell({ type: 'ready' });
        await search('Навои 5');
        expect(screen.getByText('Нашлось несколько мест. Выберите своё:')).toBeTruthy();
        expect(screen.getByLabelText('Айпери, Ош, улица Навои, 5')).toBeTruthy();
        await act(async () => { fireEvent.press(screen.getByTestId('map-picker-result-1')); });
        expect(lastCommand()).toMatchObject({ type: 'mark', lat: 40.51 });
        expect(screen.queryByTestId('map-picker-results')).toBeNull();
    });

    test('nothing found, no answer, no words: each says what to do', async () => {
        await openPicker({ address: null, lat: null, lon: null });
        await tell({ type: 'ready' });
        await search('ТЦ Табылга');
        expect(note()).toContain('Такого адреса карта не знает.');
        places = () => { throw new Error('503'); };
        await search('Масалиева 30');
        expect(note()).toContain('Поиск сейчас не отвечает.');
        await search('ул');
        expect(note()).toBe('Сначала напишите адрес.');
        expect(questions()).toHaveLength(2);
        expect(commands()).toEqual([]);
    });

    test('an answer that comes after a newer press is left alone', async () => {
        let answer: (found: unknown) => void = () => {};
        places = () => new Promise((resolve) => { answer = resolve; });
        await openPicker({ address: null, lat: null, lon: null });
        await tell({ type: 'ready' });
        await search('Масалиева 30');
        expect(screen.getByText('Ищем…')).toBeTruthy();
        await tell({ type: 'pick', lat: 40.5, lon: 72.8 });
        await act(async () => { answer([place('Ош, проспект Абсамата Масалиева, 30')]); });
        expect(screen.queryByText('Ищем…')).toBeNull();
        expect(commands()).toEqual([]);
        expect(await confirm()).toEqual({ address: 'Масалиева 30', lat: '40.500000', lon: '72.800000' });
    });

    test('the place of the old words is not put under an address that was changed meanwhile', async () => {
        await openPicker({});
        await tell({ type: 'ready' });
        const first = later();
        await search('Масалиева 30');
        // The mark still stands where the former address was.
        expect(screen.getByTestId('map-picker-confirm')).toBeDisabled();

        // Other words end the search and may be searched for at once.
        await type('Навои 5');
        expect(screen.queryByText('Ищем…')).toBeNull();
        expect(screen.getByTestId('map-picker-confirm')).toBeEnabled();
        const second = later();
        await search('Навои 5');
        await first([place('Ош, проспект Абсамата Масалиева, 30')]);
        expect(commands()).toEqual([]);
        // The end of the first search is not the end of the second.
        expect(screen.getByText('Ищем…')).toBeTruthy();
        await second([place('Ош, улица Навои, 5', { lat: 40.53 })]);
        expect(lastCommand()).toMatchObject({ type: 'mark', lat: 40.53 });
        expect(await confirm()).toEqual({ address: 'Навои 5', lat: '40.530000', lon: '72.802600' });
    });

    test('who types the address themself does not wait for the one of the map', async () => {
        await openPicker({ address: null, lat: null, lon: null });
        await tell({ type: 'ready' });
        const name = later();
        await tell({ type: 'pick', lat: 40.5, lon: 72.8 });
        expect(screen.getByTestId('map-picker-confirm')).toBeDisabled();
        await type('Навои 5');
        expect(screen.queryByText('Определяем адрес…')).toBeNull();
        expect(screen.getByTestId('map-picker-confirm')).toBeEnabled();
        await name([place('Ош, улица Навои')]);
        expect(await confirm()).toEqual({ address: 'Навои 5', lat: '40.500000', lon: '72.800000' });
    });

    test('while the address of the mark is on the way there is nothing to confirm; one that does not come is typed by hand', async () => {
        let answer: (found: unknown) => void = () => {};
        places = () => new Promise((resolve) => { answer = resolve; });
        await openPicker({ address: null, lat: null, lon: null });
        await tell({ type: 'ready' });
        await tell({ type: 'pick', lat: 40.5, lon: 72.8 });
        expect(screen.getByText('Определяем адрес…')).toBeTruthy();
        expect(screen.getByTestId('map-picker-confirm')).toBeDisabled();
        await act(async () => { answer([]); });
        expect(screen.getByText('Адреса этого места карта не знает. Впишите его сверху.')).toBeTruthy();
        expect(screen.getByTestId('map-picker-confirm')).toBeEnabled();
    });

    test('«Моё местоположение»: a sure place gets the mark, a rough one only brings the map there, a refusal says where to allow it', async () => {
        const phone = (accuracy: number) => (Location.getCurrentPositionAsync as jest.Mock).mockResolvedValueOnce({ coords: { latitude: 40.52, longitude: 72.79, accuracy } });
        const locate = () => act(async () => { fireEvent.press(screen.getByTestId('map-picker-locate')); });
        await openPicker({});
        await tell({ type: 'ready' });
        phone(1500);
        await locate();
        expect(lastCommand()).toEqual({ type: 'go', lat: 40.52, lon: 72.79, zoom: 15 });
        // The entrance marked before has not moved, and it is said.
        expect(note()).toBe('Ваше место известно только примерно. Нажмите на карте там, где вход. Метка пока стоит на прежнем месте.');
        phone(12);
        await locate();
        expect(lastCommand()).toEqual({ type: 'mark', lat: 40.52, lon: 72.79, zoom: 17 });
        expect(note()).toBe('Отметили, где вы сейчас. Проверьте, что метка стоит у входа.');

        (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({ status: 'denied' });
        await locate();
        expect(note()).toContain('Разрешите его в настройках телефона');
        expect(await confirm()).toEqual({ address: 'Как ввели', lat: '40.520000', lon: '72.790000' });
    });

    test('an entrance marked while the phone is still looking for itself stays; typed words do not stop the phone', async () => {
        const locate = () => act(async () => { fireEvent.press(screen.getByTestId('map-picker-locate')); });
        await openPicker({});
        await tell({ type: 'ready' });
        const late = slowPhone();
        await locate();
        await tell({ type: 'pick', lat: 40.55, lon: 72.81 });
        await late(12);
        expect(commands()).toEqual([]);
        expect(note()).toBe('Место отмечено. Метку можно перетащить.');

        const expected = slowPhone();
        await locate();
        await type('Навои 5');
        await expected(12);
        expect(await confirm()).toEqual({ address: 'Навои 5', lat: '40.610000', lon: '72.910000' });
    });

    test('a closed map asks for no address of the place where the phone is', async () => {
        await openPicker({ address: null, lat: null, lon: null });
        await tell({ type: 'ready' });
        const late = slowPhone();
        await act(async () => { fireEvent.press(screen.getByTestId('map-picker-locate')); });
        fireEvent.press(screen.getByTestId('map-picker-close'));
        await late(12);
        expect(api.mock.calls.filter(([endpoint]) => String(endpoint).startsWith('/map/places'))).toEqual([]);
        expect(fields()).toEqual({ address: '', lat: '', lon: '' });
    });

    test('the map that comes back with the network shows the entrance as it stands now', async () => {
        const network = (on: boolean) => (useNetworkState as jest.Mock).mockReturnValue({ isConnected: on, isInternetReachable: on, type: on ? 'WIFI' : 'NONE' });
        const rerender = await openPicker({});
        await tell({ type: 'ready' });
        await tell({ type: 'pick', lat: 40.55, lon: 72.81 });
        try {
            network(false);
            rerender(<Page />);
            expect(screen.getByText('Нет подключения к интернету')).toBeTruthy();
            expect(screen.queryByTestId('branch-map-picker-webview')).toBeNull();
        } finally {
            network(true);
        }
        rerender(<Page />);
        expect(markOfPage()).toEqual({ lat: 40.55, lon: 72.81 });
        expect(screen.getByText('Загружаем карту…')).toBeTruthy();
        await tell({ type: 'ready' });
        // The page was built with this mark: nothing to add.
        expect(commands()).toEqual([]);
        expect(await confirm()).toEqual({ address: 'Как ввели', lat: '40.550000', lon: '72.810000' });
    });

    test('an answer that comes while the map is loading anew is shown when the map is there', async () => {
        await openPicker({});
        await tell({ type: 'ready' });
        const found = later();
        await search('Масалиева 30');
        await tell({ type: 'error', reason: 'timeout' });
        fireEvent.press(screen.getByTestId('map-picker-error-retry'));
        expect(markOfPage()).toEqual({ lat: 40.5283, lon: 72.7975 });
        await found([place('Ош, проспект Абсамата Масалиева, 30')]);
        mockInject.mockClear();
        await tell({ type: 'ready' });
        expect(commands()).toEqual([{ type: 'mark', lat: 40.5407, lon: 72.8026, zoom: 17 }]);
        expect(await confirm()).toEqual({ address: 'Масалиева 30', lat: '40.540700', lon: '72.802600' });
    });

    test('a map that did not come offers to try again and opens on the place chosen before; closing keeps the form', async () => {
        await openPicker({});
        await tell({ type: 'ready' });
        await tell({ type: 'pick', lat: 40.55, lon: 72.81 });
        await tell({ type: 'error', reason: 'timeout' });
        expect(screen.getByText('Не удалось загрузить карту')).toBeTruthy();
        expect(screen.queryByTestId('branch-map-picker-webview')).toBeNull();
        fireEvent.press(screen.getByTestId('map-picker-error-retry'));
        expect(webView().props.source.html).toContain('"mark":{"lat":40.55,"lon":72.81}');

        fireEvent.press(screen.getByTestId('map-picker-close'));
        await waitFor(() => expect(screen.queryByTestId('branch-map-picker')).toBeNull());
        expect(screen.getByTestId('branch-lat').props.value).toBe('40.5283');
        expect(screen.getByTestId('branch-address').props.value).toBe('Как ввели');
    });
});

describe('BranchEditScreen: «Определить по геолокации»', () => {
    const geocode = jest.fn();
    beforeEach(() => {
        geocode.mockResolvedValue([{ formattedAddress: 'Ош, Навои 7' }]);
        (Location as unknown as { reverseGeocodeAsync: unknown }).reverseGeocodeAsync = geocode;
    });
    const locate = () => act(async () => { fireEvent.press(screen.getByText('Определить по геолокации')); });

    test('a sure place goes into the form with its address, a rough one is not taken for the entrance', async () => {
        await openForm({ address: null });
        const rough = slowPhone();
        await locate();
        await rough(2500);
        expect(screen.getByText('Ваше место известно только примерно. Отметьте вход на карте.')).toBeTruthy();
        expect(fields()).toEqual({ address: '', lat: '40.5283', lon: '72.7975' });

        const sure = slowPhone();
        await locate();
        await sure(12);
        expect(fields()).toEqual({ address: 'Ош, Навои 7', lat: '40.610000', lon: '72.910000' });
        expect(screen.queryByText(/известно только примерно/)).toBeNull();
    });

    test.each([
        ['marked on the map', async () => { await openMap(); await tell({ type: 'ready' }); await tell({ type: 'pick', lat: 40.55, lon: 72.81 }); await confirm(); }, { lat: '40.550000', lon: '72.810000' }],
        ['typed', async () => { await act(async () => { fireEvent.changeText(screen.getByTestId('branch-lat'), '40.57'); }); }, { lat: '40.57', lon: '72.7975' }],
    ])('an entrance %s before the phone has answered stays', async (_, byHand, expected) => {
        await openForm({});
        const late = slowPhone();
        await locate();
        await byHand();
        await late(12);
        expect(fields()).toEqual({ address: 'Как ввели', ...expected });
        expect(screen.getByText('Определить по геолокации')).toBeTruthy();
    });
});

describe('BranchEditScreen: a new branch with «Адреса нет»', () => {
    const save = () => act(async () => { fireEvent.press(screen.getByTestId('branch-save')); });
    const created = () => JSON.parse(String(api.mock.calls.find(([endpoint]) => endpoint === '/branches/create')![1]!.body));
    const withoutAddress = () => screen.getByTestId('branch-no-address').props.accessibilityState.checked;

    test.each([
        ['what the map calls the place is no address of the branch', null, { address: null }, true],
        ['an address typed above the map is one', 'Навои 5', { address: 'Навои 5' }, false],
    ])('%s', async (_, typed, sent, stays) => {
        isNew = true;
        places = () => [place('Ош, улица Навои')];
        await openForm({});
        fireEvent.changeText(screen.getByTestId('branch-name'), 'Центр');
        await save();
        fireEvent.press(screen.getByTestId('branch-no-address'));
        expect(withoutAddress()).toBe(true);

        await openMap();
        await tell({ type: 'ready' });
        if (typed) await type(typed);
        await tell({ type: 'pick', lat: 40.55, lon: 72.81 });
        fireEvent.press(screen.getByTestId('map-picker-confirm'));
        await waitFor(() => expect(screen.queryByTestId('branch-map-picker')).toBeNull());
        expect(withoutAddress()).toBe(stays);
        await save();
        expect(created()).toMatchObject({ lat: 40.55, lon: 72.81, ...sent });
    });
});
