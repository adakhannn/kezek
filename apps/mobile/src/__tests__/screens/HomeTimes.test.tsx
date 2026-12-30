/**
 * The plates of the home screen and the day they stand on (docs/design/CLIENT_DESIGN_DIRECTION.md §3.2, §3.3, §5.1): the nearest free time
 * of every place from GET /api/public/availability, the order of the plates, and the amber sign «Сегодня / Завтра / Другой день». The rules
 * themselves: packages/shared-client/src/homePlates.test.ts.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { addCalendarDays } from '@shared-client/homePlates';

import { apiRequest } from '../../lib/api';
import HomeScreen from '../../screens/HomeScreen';
import { formatShortDay } from '../../screens/home/homeAvailability';
import { NEVER, TODAY, TOMORROW, askedDay, free, homePage, place, serve, times } from '../homeAnswers';
import { createTestQueryClient } from '../testQueryClient';

const mockNavigate = jest.fn();
let mockFavorites = new Set<string>();

jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }) }));
jest.mock('../../hooks/useNetworkStatus', () => ({ useNetworkStatus: () => ({ isOffline: false }) }));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../screens/favorites/useFavorites', () => ({ useFavoriteIds: () => ({ ids: mockFavorites }) }));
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
const DAY_AFTER = addCalendarDays(TODAY, 2);

const PLACES = [
    place('echo', 'Эхо'),
    place('delta', 'Дельта'),
    place('charlie', 'Чарли'),
    place('alpha', 'Альфа', {
        review_avg: 4.84,
        review_count: 12,
        branches: [
            { id: 'alpha-1', name: 'Центр', address: 'Кыргызстан, Ош, улица Ленина, 1' },
            { id: 'alpha-2', name: 'Восток', address: 'Кыргызстан, Ош, улица Курманжан Датка, 7' },
        ],
    }),
    place('bravo', 'Браво'),
];

/** Bravo 10:30, Alpha 14:00 in its second branch, Charlie only the next day, Delta nothing, and Echo is missing from the answer. */
const dayOf = (day: string) => times(day, [
    free('alpha', day, '14:00', { branch: 'alpha-2', promo: true }),
    free('bravo', day, '10:30'),
    free('charlie', addCalendarDays(day, 1), '11:00'),
    free('delta', null),
]);

function show(answers: Parameters<typeof serve>[1] = {}) {
    serve(api, { [LIST]: homePage(PLACES), [TIMES]: (endpoint: string) => dayOf(askedDay(endpoint)), ...answers });
    render(<QueryClientProvider client={createTestQueryClient()}><HomeScreen /></QueryClientProvider>);
}

const plateIds = () => (screen.getByTestId('home-list').props.data as { row: { salon: { id: string } } }[]).map(({ row }) => row.salon.id);
const time = (id: string) => screen.getByTestId(`home-salon-${id}-time`);
const chosenDay = () => (['today', 'tomorrow', 'other'] as const).find((kind) => screen.getByTestId(`home-day-${kind}`).props.accessibilityState.checked);

beforeEach(() => {
    mockFavorites = new Set();
    mockNavigate.mockReset();
    api.mockReset();
});

test('the nearest time hangs first, then places without a known time, then those with nothing in two weeks', async () => {
    show();
    await screen.findByText('с 10:30');
    expect(plateIds()).toEqual(['bravo', 'alpha', 'charlie', 'echo', 'delta']);

    const call = api.mock.calls.find(([endpoint]) => endpoint.startsWith(TIMES))!;
    expect(decodeURIComponent(call[0])).toBe(`${TIMES}?day=${TODAY}&biz=alpha,bravo,charlie,delta,echo`);
    expect(call[1]).toEqual({ skipAuth: true });
});

test('a plate: what it does with the rating and «Акция», its name, the branch of the time, and «с 14:00 / Записаться»', async () => {
    show();
    await screen.findByText('с 14:00');
    const plate = screen.getByTestId('home-salon-alpha');
    for (const text of ['Барбершоп', '★\u00a04.8', 'Акция', 'Альфа', 'улица Курманжан Датка, 7', 'Записаться']) expect(within(plate).getByText(text)).toBeTruthy();
    expect(plate).toHaveProp('accessibilityRole', 'link');
    expect(plate).toHaveProp('accessibilityHint', 'Открывает страницу заведения: филиалы, услуги, команда и акции');
    expect(plate.props.accessibilityLabel).toMatch(/^Альфа, Барбершоп, .*4\.8.*, Акция, улица Курманжан Датка, 7, ближайшее время сегодня 14:00$/);
    // Without reviews nothing is said about them.
    expect(within(screen.getByTestId('home-salon-bravo')).queryByText(/★/)).toBeNull();
});

test('a time on another day says which one; nothing in two weeks and an unknown time say so', async () => {
    show();
    await screen.findByText('с 10:30');
    expect(time('charlie')).toHaveTextContent('11:00завтра');
    expect(time('delta')).toHaveTextContent('Нет мест на 2 недели');
    expect(time('echo')).toHaveTextContent('Записаться');
});

test('a plate opens the page of the place on the branch and the day of its time', async () => {
    show();
    await screen.findByText('с 14:00');
    fireEvent.press(screen.getByTestId('home-salon-alpha'));
    expect(mockNavigate).toHaveBeenLastCalledWith('Business', { slug: 'alpha-page', previewName: 'Альфа', branch: 'alpha-2', day: TODAY });
    fireEvent.press(screen.getByTestId('home-salon-charlie'));
    expect(mockNavigate).toHaveBeenLastCalledWith('Business', { slug: 'charlie-page', previewName: 'Чарли', branch: 'charlie-1', day: TOMORROW });
    // Without a time: the day of the list.
    fireEvent.press(screen.getByTestId('home-salon-delta'));
    expect(mockNavigate).toHaveBeenLastCalledWith('Business', { slug: 'delta-page', previewName: 'Дельта', branch: 'delta-1', day: TODAY });
});

test('the client\'s favourites hang first', async () => {
    mockFavorites = new Set(['charlie-1']);
    show();
    await screen.findByText('с 10:30');
    expect(plateIds().slice(0, 2)).toEqual(['charlie', 'bravo']);
});

test('while the times are on their way the plates are there already; a failure leaves «Записаться», not an error', async () => {
    show({ [TIMES]: () => NEVER });
    expect(await screen.findByTestId('home-salon-alpha-time-loading')).toBeTruthy();
    expect(plateIds()).toEqual(['echo', 'delta', 'charlie', 'alpha', 'bravo']);
    expect(screen.getByTestId('home-salon-alpha').props.accessibilityLabel).not.toMatch(/ближайшее время|Нет мест/);
    screen.unmount();

    show({ [TIMES]: new Error('HTTP 503') });
    expect(await screen.findByTestId('home-salon-alpha-time', {}, { timeout: 5000 })).toHaveTextContent('Записаться');
    expect(screen.queryByTestId('home-failed')).toBeNull();
    expect(screen.queryByTestId('home-note')).toBeNull();
});

test('«Завтра»: the plates keep their times until the new ones come', async () => {
    let answer: (value: unknown) => void = () => undefined;
    show({ [TIMES]: (endpoint: string) => (askedDay(endpoint) === TODAY ? dayOf(TODAY) : new Promise((resolve) => { answer = resolve; })) });
    await screen.findByText('с 14:00');
    expect(chosenDay()).toBe('today');

    fireEvent.press(screen.getByTestId('home-day-tomorrow'));
    expect(chosenDay()).toBe('tomorrow');
    await waitFor(() => expect(api).toHaveBeenCalledWith(expect.stringContaining(`day=${TOMORROW}`), { skipAuth: true }));
    expect(time('alpha')).toHaveTextContent('с 14:00Записаться');
    expect(screen.queryByTestId('home-salon-alpha-time-loading')).toBeNull();

    await act(async () => { answer(times(TOMORROW, [free('alpha', TOMORROW, '16:30'), free('bravo', DAY_AFTER, '09:00')])); });
    expect(await screen.findByText('с 16:30')).toBeTruthy();
    expect(time('bravo')).toHaveTextContent(`09:00${formatShortDay(DAY_AFTER, 'ru', { lower: true, now: new Date(`${DAY_AFTER}T12:00:00Z`) })}`);
    fireEvent.press(screen.getByTestId('home-salon-alpha'));
    expect(mockNavigate).toHaveBeenLastCalledWith('Business', expect.objectContaining({ day: TOMORROW }));
});

test('«Другой день»: a sheet with 14 days; the button then names the chosen one, and the note says when nothing is free on it', async () => {
    const later = addCalendarDays(TODAY, 3);
    show({ [TIMES]: (endpoint: string) => (askedDay(endpoint) === later ? times(later, [free('alpha', addCalendarDays(later, 1)), free('bravo', null)]) : dayOf(askedDay(endpoint))) });
    await screen.findByText('с 14:00');
    expect(screen.getByTestId('home-day-other')).toHaveTextContent('Другой день');

    fireEvent.press(screen.getByTestId('home-day-other'));
    expect(await screen.findByText('Выберите день')).toBeTruthy();
    for (const days of [0, 13]) expect(screen.getByTestId(`home-day-sheet-days-${addCalendarDays(TODAY, days)}`)).toBeTruthy();
    expect(screen.queryByTestId(`home-day-sheet-days-${addCalendarDays(TODAY, 14)}`)).toBeNull();
    fireEvent.press(screen.getByTestId(`home-day-sheet-days-${later}`));

    expect(chosenDay()).toBe('other');
    expect(screen.getByTestId('home-day-other')).toHaveTextContent(formatShortDay(later, 'ru', { now: new Date(`${later}T12:00:00Z`) }));
    expect(await screen.findByText('На этот день свободного времени нет. Ниже ближайшее.')).toBeTruthy();
});

test('late in the evening the list opens on tomorrow by itself, and today can still be looked at', async () => {
    show({ [TIMES]: (endpoint: string) => times(askedDay(endpoint), [free('alpha', TOMORROW, '09:00'), free('bravo', TOMORROW, '12:00')]) });
    expect(await screen.findByText('Сегодня свободного времени уже нет. Показываем завтра.')).toBeTruthy();
    expect(chosenDay()).toBe('tomorrow');
    expect(time('alpha')).toHaveTextContent('с 09:00Записаться');

    fireEvent.press(screen.getByTestId('home-day-today'));
    expect(await screen.findByText('Сегодня свободного времени уже нет. Ниже ближайшее.')).toBeTruthy();
    expect(chosenDay()).toBe('today');
    expect(time('alpha')).toHaveTextContent('09:00завтра');
});

test('a branch that was not read may hide free time: nothing is claimed about the day', async () => {
    show({ [TIMES]: (endpoint: string) => times(askedDay(endpoint), [free('alpha', TOMORROW, '09:00'), free('bravo', null, '', { read: false })]) });
    await waitFor(() => expect(time('alpha')).toHaveTextContent('09:00завтра'));
    expect(chosenDay()).toBe('today');
    expect(screen.queryByTestId('home-note')).toBeNull();
    expect(time('bravo')).toHaveTextContent('Записаться');
});

test('«Живая очередь» hangs on who takes people from it right now, not on a day ahead', async () => {
    show({ [LIST]: homePage(PLACES, { queues: ['bravo'] }) });
    await screen.findByText('с 10:30');
    expect(screen.getByTestId('home-salon-bravo-queue')).toHaveTextContent('Живая очередь');
    expect(screen.getByTestId('home-salon-bravo').props.accessibilityLabel).toContain('Живая очередь');
    expect(screen.queryByTestId('home-salon-alpha-queue')).toBeNull();

    fireEvent.press(screen.getByTestId('home-day-tomorrow'));
    await waitFor(() => expect(screen.queryByTestId('home-salon-bravo-queue')).toBeNull());
});

test('the logo of the place; the picture of what it does until the logo is there, and when it does not load', async () => {
    const logo_url = 'https://cdn.test/logo.png';
    show({ [LIST]: homePage([place('alpha', 'Альфа', { logo_url }), place('bravo', 'Браво', { logo_url }), place('charlie', 'Чарли')]) });
    const logo = await screen.findByTestId('home-salon-alpha-logo');
    const kindShown = (id: string) => within(screen.getByTestId(`home-salon-${id}`)).queryByText('cut-outline') !== null;
    expect(logo.props.source).toEqual({ uri: logo_url });
    expect(['alpha', 'bravo', 'charlie'].map(kindShown)).toEqual([true, true, true]);
    expect(screen.queryByTestId('home-salon-charlie-logo')).toBeNull();

    fireEvent(logo, 'load');
    fireEvent(screen.getByTestId('home-salon-bravo-logo'), 'error');
    expect(['alpha', 'bravo'].map(kindShown)).toEqual([false, true]);
    expect(screen.queryByTestId('home-salon-bravo-logo')).toBeNull();
});
