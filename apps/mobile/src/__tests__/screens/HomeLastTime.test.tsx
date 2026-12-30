/**
 * The start of the home screen (docs/design/CLIENT_DESIGN_DIRECTION.md §5.1): the places of last time, kept on the phone, hang at once until
 * the present list is there (W-005). The filters and the plates themselves: HomeScreen.test.tsx, HomeTimes.test.tsx.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider, onlineManager } from '@tanstack/react-query';

import { apiRequest } from '../../lib/api';
import HomeScreen from '../../screens/HomeScreen';
import type { HomePage } from '../../screens/home/homeApi';
import { NAILS, NEVER, TODAY, free, homePage, place, serve, times } from '../homeAnswers';
import { createTestQueryClient } from '../testQueryClient';

const mockFiles = new Map<string, string>();
let mockAudience: 'women' | 'men' | null = null;
let mockReady = true;

jest.mock('expo-file-system', () => ({
    Paths: { cache: 'cache' },
    File: jest.fn((...parts: string[]) => {
        const uri = parts.join('/');
        return {
            get exists() { return mockFiles.has(uri); },
            textSync: () => mockFiles.get(uri),
            write: (text: string) => { mockFiles.set(uri, text); },
        };
    }),
}));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }) }));
jest.mock('../../contexts/AudienceContext', () => ({ useAudience: () => ({ audience: mockAudience, choose: jest.fn(), saveFailed: false, ready: mockReady }) }));
jest.mock('../../hooks/useNetworkStatus', () => ({ useNetworkStatus: () => ({ isOffline: false }) }));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../screens/favorites/useFavorites', () => ({ useFavoriteIds: () => ({ ids: new Set() }) }));
jest.mock('../../lib/supabase', () => ({
    supabase: {
        auth: {
            getUser: jest.fn(async () => ({
                data: { user: null },
                error: Object.assign(new Error('Auth session missing!'), { name: 'AuthSessionMissingError' }),
            })),
        },
    },
}));

const api = jest.mocked(apiRequest);
const LIST = '/mobile/home';
const TIMES = '/public/availability';
const FILE = 'cache/home-1.json';
const [ALPHA, BRAVO, CHARLIE] = [place('alpha', 'Альфа'), place('bravo', 'Браво'), place('charlie', 'Чарли')];

const show = () => render(<QueryClientProvider client={createTestQueryClient()}><HomeScreen /></QueryClientProvider>);
/** The questions about the list and its times, in their order. */
const asked = () => api.mock.calls.map(([endpoint]) => decodeURIComponent(endpoint)).filter((endpoint) => endpoint.startsWith(LIST) || endpoint.startsWith(TIMES));
const plateIds = () => (screen.getByTestId('home-list').props.data as { row: { salon: { id: string } } }[]).map(({ row }) => row.salon.id);
const time = (id: string) => screen.getByTestId(`home-salon-${id}-time`);
const timeIsComing = (id: string) => screen.queryByTestId(`home-salon-${id}-time-loading`) !== null;

/** Its sign hangs dimmed: something else has been chosen. */
function dimmed(id: string): boolean {
    for (let node = screen.getByTestId(`home-salon-${id}`).parent; node; node = node.parent) {
        const { opacity } = StyleSheet.flatten(node.props.style) ?? {};
        if (typeof opacity === 'number' && opacity < 1) return true;
    }
    return false;
}

/** An answer that comes when the test says so. */
function later() {
    let resolve: (value: unknown) => void = () => undefined;
    const promise = new Promise((done) => { resolve = done; });
    return { promise, come: (value: unknown) => act(async () => { resolve(value); }) };
}

/** An earlier start of the app: the list has come, with its free times. */
async function lastTime(salons = [ALPHA, BRAVO], more: Parameters<typeof homePage>[1] = {}) {
    serve(api, { [LIST]: homePage(salons, more), [TIMES]: times(TODAY, salons.map(({ id }) => free(id, TODAY))) });
    show();
    if (salons.length > 0) await screen.findAllByText('с 14:00');
    else await screen.findByTestId('home-nobody');
    screen.unmount();
    api.mockReset();
}

beforeEach(() => {
    mockFiles.clear();
    mockAudience = null;
    mockReady = true;
    api.mockReset();
});

test('the places of last time hang in the first frame, their free times are asked beside the list; then the present ones take their place', async () => {
    await lastTime([ALPHA, BRAVO], { queues: ['alpha'] });
    const list = later();
    const freeTimes = later();
    serve(api, {
        [LIST]: () => list.promise,
        [TIMES]: (endpoint: string) => (decodeURIComponent(endpoint).endsWith('alpha,bravo') ? freeTimes.promise : times(TODAY, [free('bravo', TODAY, '11:00'), free('charlie', TODAY, '12:00')])),
    });
    show();
    expect(screen.queryByTestId('home-loading')).toBeNull();
    expect(plateIds()).toEqual(['alpha', 'bravo']);
    // Neither a time nor a queue of last time is told.
    expect(['alpha', 'bravo'].map(timeIsComing)).toEqual([true, true]);
    expect(screen.queryByTestId('home-salon-alpha-queue')).toBeNull();
    expect(dimmed('alpha')).toBe(false);
    expect(screen.getByTestId('home-kind-barbershop')).toBeTruthy();
    expect(asked()).toEqual([`${LIST}?page=1`, `${TIMES}?day=${TODAY}&biz=alpha,bravo`]);

    await freeTimes.come(times(TODAY, [free('alpha', TODAY, '15:00'), free('bravo', TODAY, '10:30')]));
    expect(await screen.findByText('с 10:30')).toBeTruthy();
    expect(plateIds()).toEqual(['bravo', 'alpha']);

    await list.come(homePage([{ ...BRAVO, name: 'Браво и друзья' }, CHARLIE], { queues: ['charlie'] }));
    expect(await screen.findByText('с 12:00')).toBeTruthy();
    expect(plateIds()).toEqual(['bravo', 'charlie']);
    expect(screen.getByText('Браво и друзья')).toBeTruthy();
    expect(screen.getByTestId('home-salon-charlie-queue')).toBeTruthy();
});

test('the same places, now in another order: their times are not asked again when the list comes', async () => {
    await lastTime();
    const list = later();
    serve(api, { [LIST]: () => list.promise, [TIMES]: times(TODAY, [free('alpha', TODAY, '15:00'), free('bravo', TODAY, '16:00')]) });
    show();
    expect(await screen.findByText('с 15:00')).toBeTruthy();
    await list.come(homePage([BRAVO, ALPHA], { queues: ['bravo'] }));
    expect(await screen.findByTestId('home-salon-bravo-queue')).toBeTruthy();
    expect(time('alpha')).toHaveTextContent('с 15:00Записаться');
    expect(asked()).toHaveLength(2);
});

describe('what is kept', () => {
    const kept = () => (JSON.parse(mockFiles.get(FILE)!) as { page: HomePage }).page;

    test('the list everybody begins from, without what was true at that moment only', async () => {
        serve(api, {
            [LIST]: (endpoint: string) => homePage(endpoint.includes('cat=') ? [CHARLIE] : endpoint.includes('q=') ? [BRAVO] : [ALPHA, BRAVO], { queues: ['alpha'], kinds: [NAILS, ALPHA.kind!] }),
            [TIMES]: times(TODAY, []),
        });
        show();
        await screen.findByTestId('home-salon-alpha');
        fireEvent.press(screen.getByTestId(`home-kind-${NAILS.slug}`));
        await screen.findByTestId('home-salon-charlie');
        fireEvent.press(screen.getByTestId(`home-kind-${NAILS.slug}`));
        fireEvent.changeText(screen.getByTestId('home-search'), 'Браво');
        await waitFor(() => expect(plateIds()).toEqual(['bravo']));
        expect(kept().salons.map(({ id }) => id)).toEqual(['alpha', 'bravo']);
        expect(kept()).toMatchObject({ queues: [], facts: { queueExists: false, free: false } });
    });

    // A build with another shape would otherwise read the file of the former one: raise the number in its name (lastHome.ts).
    test('the shape of the file goes with its number', async () => {
        await lastTime();
        const page = kept();
        const [salon] = page.salons;
        expect(FILE).toBe('cache/home-1.json');
        expect([page, page.filters, page.kinds[0], salon, salon.kind, salon.branches[0]].map((part) => Object.keys(part ?? {}).sort().join())).toEqual([
            'facts,filters,kinds,queues,salons,total',
            'audience,kind,q',
            'name,slug',
            'address,branches,cover_url,id,kind,liveQueue,logo_url,name,review_avg,review_count,slug',
            'name,slug',
            'address,id,name',
        ]);
    });

    test('a phone that keeps nothing shows the list all the same', async () => {
        jest.spyOn(mockFiles, 'set').mockImplementation(() => { throw new Error('no space left'); });
        await lastTime();
        expect(mockFiles.size).toBe(0);
        jest.restoreAllMocks();
    });
});

describe('the shapes of plates wait for the list', () => {
    const age = (ms: number) => {
        const stored = JSON.parse(mockFiles.get(FILE)!) as { at: number };
        mockFiles.set(FILE, JSON.stringify({ ...stored, at: stored.at - ms }));
    };

    test.each<[string, () => void]>([
        ['the other side is chosen', () => { mockAudience = 'men'; }],
        ['the stored side has not been read yet', () => { mockReady = false; }],
        ['a day has passed', () => age(24 * 60 * 60_000)],
        ['the clock of the phone was set back', () => age(-60_000)],
        ['the file is broken', () => { mockFiles.set(FILE, '{"at":17'); }],
        ['the file is of something else', () => { mockFiles.set(FILE, '{}'); }],
        ['the page is of another build', () => { mockFiles.set(FILE, mockFiles.get(FILE)!.replaceAll('"branches"', '"places"')); }],
        ['the system has cleared the cache', () => { mockFiles.clear(); }],
    ])('%s', async (_why, change) => {
        await lastTime();
        change();
        serve(api, { [LIST]: () => NEVER, [TIMES]: () => NEVER });
        show();
        expect(screen.getByTestId('home-loading')).toBeTruthy();
        expect(plateIds()).toEqual([]);
        await act(async () => undefined);
        expect(asked().filter((endpoint) => endpoint.startsWith(TIMES))).toEqual([]);
    });

    test('nobody last time is not «никого нет» now', async () => {
        await lastTime([]);
        serve(api, { [LIST]: () => NEVER });
        show();
        expect(screen.getByTestId('home-loading')).toBeTruthy();
        expect(screen.queryByTestId('home-nobody')).toBeNull();
    });
});

test('the present list could not be read: the places of last time do not stand for it', async () => {
    await lastTime();
    serve(api, { [LIST]: new Error('HTTP 500'), [TIMES]: () => NEVER });
    show();
    expect(plateIds()).toEqual(['alpha', 'bravo']);
    expect(await screen.findByText('Не удалось загрузить список')).toBeTruthy();
    expect(plateIds()).toEqual([]);
});

test('a start without a connection says so', async () => {
    await lastTime();
    onlineManager.setOnline(false);
    api.mockRejectedValue(new TypeError('Network request failed'));
    try {
        show();
        expect(await screen.findByTestId('home-failed')).toBeTruthy();
        expect(plateIds()).toEqual([]);
    } finally {
        onlineManager.setOnline(true);
    }
});

test('a kind chosen before the list came: the places of last time stay, dimmed, until its own are there', async () => {
    await lastTime();
    const nails = later();
    serve(api, { [LIST]: (endpoint: string) => (endpoint.includes('cat=') ? nails.promise : NEVER), [TIMES]: (endpoint: string) => times(TODAY, [free(endpoint.includes('charlie') ? 'charlie' : 'alpha', TODAY)]) });
    show();
    fireEvent.press(screen.getByTestId(`home-kind-${NAILS.slug}`));
    await waitFor(() => expect(asked()).toContain(`${LIST}?cat=${NAILS.slug}&page=1`));
    expect(plateIds()).toEqual(['alpha', 'bravo']);
    expect(dimmed('alpha')).toBe(true);
    await nails.come(homePage([CHARLIE]));
    await waitFor(() => expect(plateIds()).toEqual(['charlie']));
    expect(dimmed('charlie')).toBe(false);
});
