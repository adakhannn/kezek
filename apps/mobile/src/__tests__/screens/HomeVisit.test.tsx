/**
 * The client's own visit on the home screen (docs/design/CLIENT_DESIGN_DIRECTION.md §5.1): their nearest booking, or their place in a live
 * queue, hangs first; the title then offers another booking.
 */
import React from 'react';
import { Linking } from 'react-native';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import type { ClientBookingListItemDto } from '@shared-client/types';

import { createTranslate } from '../../i18n/translate';
import { apiRequest } from '../../lib/api';
import { NavigationSessionProvider } from '../../navigation/NavigationSessionContext';
import HomeScreen from '../../screens/HomeScreen';
import { nearestVisit, visitText } from '../../screens/home/homeVisit';
import { TODAY, TOMORROW, at, free, homePage, place, serve, times } from '../homeAnswers';
import { createTestQueryClient } from '../testQueryClient';

const mockNavigate = jest.fn();
let mockUser: { id: string } | null = { id: 'user-1' };

jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }) }));
jest.mock('../../hooks/useNetworkStatus', () => ({ useNetworkStatus: () => ({ isOffline: false }) }));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../lib/supabase', () => ({
    supabase: {
        auth: {
            getUser: jest.fn(async () => (mockUser
                ? { data: { user: mockUser }, error: null }
                : { data: { user: null }, error: Object.assign(new Error('Auth session missing!'), { name: 'AuthSessionMissingError' }) })),
            getSession: jest.fn(async () => ({ data: { session: mockUser ? { user: mockUser } : null } })),
        },
    },
}));

const api = jest.mocked(apiRequest);
const later = (iso: string, minutes: number) => new Date(Date.parse(iso) + minutes * 60_000).toISOString();

const booking = (id: string, start: string, more: Partial<ClientBookingListItemDto> = {}): ClientBookingListItemDto => ({
    id,
    start_at: start,
    end_at: later(start, 60),
    status: 'confirmed',
    service: { name_ru: 'Стрижка' },
    staff: { full_name: 'Айбек Осмонов' },
    branch: { name: 'Центр', address: 'Кыргызстан, Ош, улица Ленина, 1' },
    business: { name: 'Альфа', slug: 'alpha', tz: 'Asia/Bishkek' },
    ...more,
});

const ticket = (more: object = {}) => ({
    id: 'ticket-1', status: 'waiting', booking_id: 'b-queue', staff_id: 's-1', start_at: at(TODAY, '14:20'), end_at: at(TODAY, '14:50'), eta_start: at(TODAY, '14:20'),
    people_ahead: 2, booked_ahead: 0, delay_min: 0, fits_today: true, joined_at: at(TODAY, '13:00'), services: [],
    business: { name: 'Браво', slug: 'bravo', tz: 'Asia/Bishkek' }, branch: { name: 'Рынок', address: 'Кыргызстан, Ош, улица Курманжан Датка, 7' }, staff: null, ...more,
});

function show({ bookings = [], tickets = [], details = new Error('HTTP 500') }: { bookings?: unknown; tickets?: object[]; details?: object } = {}) {
    serve(api, {
        '/mobile/home': homePage([place('alpha', 'Альфа')]),
        '/public/availability': times(TODAY, [free('alpha', TODAY)]),
        '/me/roles': { data: { isBusinessManager: false, isStaff: false } },
        '/mobile/bookings': bookings as object,
        '/mobile/bookings/': details,
        '/api/queue/my': { ok: true, data: { items: tickets } },
    });
    const session = mockUser ? { user: mockUser } as Session : null;
    render(
        <QueryClientProvider client={createTestQueryClient()}>
            <NavigationSessionProvider value={{ session, hasSession: Boolean(session) }}><HomeScreen /></NavigationSessionProvider>
        </QueryClientProvider>,
    );
}

beforeEach(() => {
    mockUser = { id: 'user-1' };
    mockNavigate.mockReset();
    api.mockReset();
});
afterEach(() => { jest.restoreAllMocks(); });

test('the nearest booking: its state, when and where, the way to it and the booking itself', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    show({
        bookings: { ok: true, data: [booking('b-later', '2099-02-01T05:00:00Z'), booking('b-next', '2099-01-15T08:00:00Z')] },
        details: { ok: true, data: { ...booking('b-next', '2099-01-15T08:00:00Z'), branch: { name: 'Центр', address: 'Кыргызстан, Ош, улица Ленина, 1', lat: 40.52, lon: 72.8 } } },
    });
    const card = await screen.findByTestId('home-visit');
    for (const text of ['Вы записаны', /^\S+, 15 янв\.? в 14:00$/, 'Альфа, мастер Айбек Осмонов', 'улица Ленина, 1']) expect(within(card).getByText(text)).toBeTruthy();
    expect(screen.getByTestId('home-title')).toHaveTextContent('Записаться ещё раз');
    expect(screen.queryByText(/Без звонков и переписки/)).toBeNull();

    fireEvent.press(screen.getByTestId('home-visit-open'));
    expect(mockNavigate).toHaveBeenCalledWith('BookingDetails', { id: 'b-next' });

    // The point on the map is known with the booking itself, until then the address leads the way.
    await waitFor(() => expect(api).toHaveBeenCalledWith('/mobile/bookings/b-next', { method: 'GET' }));
    await waitFor(() => {
        fireEvent.press(screen.getByTestId('home-visit-directions'));
        expect(decodeURIComponent(String(open.mock.calls.at(-1)?.[0]))).toContain('40.52,72.8');
    });
});

test('the time is the business\'s own (ARCH-11)', async () => {
    show({ bookings: [booking('b-almaty', '2099-01-15T14:00:00Z', { business: { name: 'Алма', slug: 'alma', tz: 'Asia/Almaty' } })] });
    // 14:00Z is 19:00 in Almaty; the zone of Osh would say 20:00.
    expect(await screen.findByText(/ в 19:00$/)).toBeTruthy();
});

test('a day the salon has closed: it has not decided about the booking yet, so nobody is told «Вы записаны»', async () => {
    const own = booking('b-next', '2099-01-15T08:00:00Z');
    show({ bookings: [own], details: { ...own, day_closed: true } });
    expect(await screen.findByText('Салон уточняет время')).toBeTruthy();
    expect(screen.queryByText('Вы записаны')).toBeNull();
});

test('a place in the live queue hangs before a booking, with the people ahead and the estimate', async () => {
    show({ bookings: [booking('b-next', '2099-01-15T08:00:00Z')], tickets: [ticket()] });
    const card = await screen.findByTestId('home-visit');
    for (const text of ['Живая очередь', 'Перед вами 2 человека', 'Подойти примерно в 14:20', 'Браво, улица Курманжан Датка, 7']) expect(within(card).getByText(text)).toBeTruthy();
    fireEvent.press(within(card).getByText('Моё место'));
    expect(mockNavigate).toHaveBeenCalledWith('MyQueue', { entryId: 'ticket-1' });
});

test.each([
    ['called', { status: 'called' }, 'Мастер готов — подходите'],
    ['not today any more', { fits_today: false, people_ahead: 4 }, 'Перед вами 4 человека'],
])('a queue without an estimate: %s', async (_case, more, headline) => {
    show({ tickets: [ticket(more)] });
    expect(await screen.findByText(headline)).toBeTruthy();
    expect(screen.queryByText(/Подойти примерно/)).toBeNull();
});

test('a finished place in the queue, or bookings that were not read: the screen stands without a visit', async () => {
    show({ bookings: new Error('HTTP 500'), tickets: [ticket({ status: 'done' })] });
    await screen.findByTestId('home-salon-alpha');
    await waitFor(() => expect(api).toHaveBeenCalledWith('/mobile/bookings'));
    expect(screen.queryByTestId('home-visit')).toBeNull();
    expect(screen.getByTestId('home-title')).toHaveTextContent('Выберите время и приходите');
});

test('signed out nothing of one\'s own is asked for', async () => {
    mockUser = null;
    show();
    await screen.findByTestId('home-salon-alpha');
    expect(api.mock.calls.map(([endpoint]) => endpoint).filter((endpoint) => /bookings|queue|roles/.test(endpoint))).toEqual([]);
});

describe('which booking is the nearest', () => {
    const NOW = new Date(at(TODAY, '12:00'));

    test('it has not ended, it is not cancelled, and it is not the estimate of a live queue', () => {
        expect(nearestVisit([
            booking('ended', at(TODAY, '10:00')),
            booking('cancelled', at(TODAY, '13:00'), { status: 'cancelled' }),
            booking('queue', at(TODAY, '13:30'), { walk_in: true }),
            booking('later', at(TOMORROW, '09:00')),
            booking('hold', at(TODAY, '15:00'), { status: 'hold' }),
        ], NOW)).toMatchObject({ id: 'hold', status: 'hold' });
        // The one that goes on right now.
        expect(nearestVisit([booking('now', at(TODAY, '11:30'))], NOW)?.id).toBe('now');
        expect(nearestVisit([booking('ended', at(TODAY, '11:00'))], NOW)).toBeNull();
    });

    test.each([
        ['ru', ['Вы записаны', 'Сегодня в 15:00', 'Альфа, мастер Айбек Осмонов'], 'Завтра в 09:00'],
        ['ky', ['Сиз жазылдыңыз', 'Бүгүн саат 15:00', 'Альфа, чебер Айбек Осмонов'], 'Эртең саат 09:00'],
        ['en', ['You are booked', 'Today at 15:00', 'Альфа, with Aybek Osmonov'], 'Tomorrow at 09:00'],
    ] as const)('in words, %s', (locale, [kind, when, where], tomorrow) => {
        const t = createTranslate(locale);
        const own = nearestVisit([booking('today', at(TODAY, '15:00'))], NOW)!;
        const text = visitText(own, NOW, t);
        expect(text).toMatchObject({ kind, when, where });
        expect(visitText(nearestVisit([booking('t', at(TOMORROW, '09:00'))], NOW)!, NOW, t).when).toBe(tomorrow);
        expect(visitText({ ...own, status: 'hold' }, NOW, t).kind).not.toBe(kind);
    });
});
