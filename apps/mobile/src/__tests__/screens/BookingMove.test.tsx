/** The business moves a booking in the app, and its client hears of it (docs/BOOKING_CANCELLATION.md). */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';
import type { BookingHistoryDto, BookingMoveDto, BookingMoveOptionsDto } from '@shared-client/types';

import BookingHistorySection from '../../components/BookingHistorySection';
import BookingMovedCard from '../../components/BookingMovedCard';
import BookingTeamActions from '../../components/BookingTeamActions';
import MoveBookingSheet from '../../components/MoveBookingSheet';
import { bookingHistoryEn } from '../../i18n/dictionaries/bookingHistory.en';
import { bookingHistoryKy } from '../../i18n/dictionaries/bookingHistory.ky';
import { bookingHistoryRu } from '../../i18n/dictionaries/bookingHistory.ru';
import { apiRequest } from '../../lib/api';
import BookingRowActions from '../../screens/manage/bookings/BookingRowActions';
import { createTestQueryClient } from '../testQueryClient';

// The first render loads the whole sheet; on a busy runner that alone can take the default five seconds.
jest.setTimeout(30000);

const mockToast = jest.fn();
const mockKeys = new Map<string, string>();
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockToast }) }));
jest.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: jest.fn() }) }));
jest.mock('../../lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: 'manager' } } } }) } } }));
jest.mock('../../lib/bookingRequest', () => ({
    getBookingRequestKey: jest.fn(async (_user: string, input: object) => {
        const key = JSON.stringify(input);
        if (!mockKeys.has(key)) mockKeys.set(key, `key-${mockKeys.size + 1}`);
        return mockKeys.get(key);
    }),
    acknowledgeBookingRequest: jest.fn(async (_user: string, input: object) => { mockKeys.set(JSON.stringify(input), `new-${mockKeys.size}`); }),
}));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
const at = (time: string) => `${day}T${time}:00Z`;
const options = (over: Partial<BookingMoveOptionsDto> = {}): BookingMoveOptionsDto => ({
    day, tz: 'UTC', start_at: at('06:00'), end_at: at('07:00'), client_reachable: true, client_phone: '+996555000111',
    staff: [{ id: 's-1', name: 'Айгуль', current: true, starts: [at('08:00')] }, { id: 's-2', name: 'Бермет', current: false, starts: [at('06:00'), at('09:00')] }], ...over,
});
const posts = () => api.mock.calls.filter(([, init]) => init?.method === 'POST');
const body = (index = 0) => JSON.parse(String(posts()[index][1]!.body));
let move: () => Promise<unknown>;
let history: BookingHistoryDto;
let offered: BookingMoveOptionsDto;

const show = (element: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{element}</QueryClientProvider>);
const sheet = (onClose = jest.fn()) => { show(<MoveBookingSheet bookingId="b-1" startAt={at('06:00')} timezone="UTC" onClose={onClose} />); return onClose; };

beforeEach(() => {
    jest.clearAllMocks();
    mockKeys.clear();
    offered = options();
    history = { created_at: at('01:00'), events: [], request: null, actions: { can_cancel: true, can_request: false, can_withdraw: false, can_decide: false, can_move: true } };
    move = async () => ({ ok: true, data: { moved: true } });
    api.mockImplementation((async (url: string, init?: { method?: string }) => {
        if (init?.method === 'POST') return move();
        return String(url).endsWith('/history') ? { ok: true, data: history } : { ok: true, data: offered };
    }) as never);
});

test('another master, a free time and a reason; then the toast and the sheet is gone', async () => {
    const onClose = sheet();
    expect(await screen.findByText('08:00')).toBeTruthy();
    expect(api.mock.calls[0][0]).toBe(`/api/bookings/b-1/move?day=${day}`);
    fireEvent.press(screen.getByText('Бермет'));
    fireEvent.press(screen.getByText('09:00'));
    fireEvent.press(screen.getByTestId('move-confirm'));
    expect(posts()).toHaveLength(0);
    fireEvent.press(screen.getByTestId('cancel-reason-business_closed'));
    expect(screen.queryByTestId('move-tell-client')).toBeNull();
    fireEvent.press(screen.getByTestId('move-confirm'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(posts()[0][0]).toBe('/api/bookings/b-1/move');
    expect(body()).toEqual({ start_at: at('09:00'), staff_id: 's-2', reason_code: 'business_closed' });
    expect(mockToast).toHaveBeenCalledWith('Запись перенесена.', 'success');
});

test('from a refused schedule change the move opens at once, only for who may move', async () => {
    const card = () => show(<BookingTeamActions bookingId="b-1" startAt={at('06:00')} timezone="UTC" openMove />);
    const { unmount } = card();
    expect(await screen.findByText('Перенести запись')).toBeTruthy();
    unmount();
    history = { ...history, actions: { ...history.actions!, can_move: false, can_request: true } };
    card();
    expect(await screen.findByTestId('booking-request-open')).toBeTruthy();
    expect(screen.queryByText('Перенести запись')).toBeNull();
});

test('a client no message reaches is called first', async () => {
    offered = options({ client_reachable: false });
    sheet();
    fireEvent.press(await screen.findByText('08:00'));
    fireEvent.press(screen.getByTestId('cancel-reason-mistake'));
    expect(screen.getByText(/Сообщение до клиента не дойдёт/)).toBeTruthy();
    fireEvent.press(screen.getByTestId('move-confirm'));
    expect(posts()).toHaveLength(0);
    fireEvent.press(screen.getByTestId('move-told'));
    fireEvent.press(screen.getByTestId('move-confirm'));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(body()).toMatchObject({ client_told: true });
});

test('a taken time is said in the sheet; a lost answer is repeated with the same key', async () => {
    move = async () => { throw new ApiError('Это время уже заняли.', 409, { error: 'booking_slot_unavailable', message: 'Это время уже заняли.' }); };
    const onClose = sheet();
    fireEvent.press(await screen.findByText('08:00'));
    fireEvent.press(screen.getByTestId('cancel-reason-mistake'));
    fireEvent.press(screen.getByTestId('move-confirm'));
    expect((await screen.findByTestId('move-error')).props.children).toContain('заняли');
    await waitFor(() => expect(api.mock.calls.filter(([url]) => String(url).includes('?day='))).toHaveLength(2));

    move = async () => { throw new Error('Network request failed'); };
    fireEvent.press(await screen.findByText('08:00'));
    fireEvent.press(screen.getByTestId('move-confirm'));
    await waitFor(() => expect(posts()).toHaveLength(2));
    await waitFor(() => expect(screen.getByTestId('move-error')).toBeTruthy());
    move = async () => ({ ok: true, data: { moved: true } });
    fireEvent.press(screen.getByTestId('move-confirm'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const keys = posts().map(([, init]) => (init!.headers as Record<string, string>)['Idempotency-Key']);
    expect(keys[1]).not.toBe(keys[0]);
    expect(keys[2]).toBe(keys[1]);
});

test('«Не смогу принять»: another master first and the ready-made reason; the master\'s own words are not carried', async () => {
    history = { ...history, request: { id: 'r-1', at: at('01:00'), staff_name: 'Айгуль', mine: false, reason_code: 'master_unavailable', reason_text: null }, actions: { ...history.actions!, can_decide: true } };
    const first = show(<BookingTeamActions bookingId="b-1" startAt={at('06:00')} timezone="UTC" />);
    fireEvent.press(await screen.findByTestId('booking-request-move'));
    fireEvent.press(await screen.findByText('06:00'));
    fireEvent.press(screen.getByTestId('move-confirm'));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(body()).toEqual({ start_at: at('06:00'), staff_id: 's-2', reason_code: 'master_unavailable', cancel_request_id: 'r-1' });
    first.unmount();

    history = { ...history, request: { ...history.request!, reason_code: 'other', reason_text: 'Семейные дела' } };
    show(<BookingTeamActions bookingId="b-1" startAt={at('06:00')} timezone="UTC" />);
    fireEvent.press(await screen.findByTestId('booking-request-move'));
    expect(await screen.findByText('06:00')).toBeTruthy();
    expect(screen.getByTestId('cancel-reason-other').props.accessibilityState.checked).toBe(false);
});

test('the list offers a move for a confirmed visit that has not begun', () => {
    const row = (status: 'confirmed' | 'hold', startAt: string, walkIn = false) => (
        <BookingRowActions bookingId="b-1" status={status} startAt={startAt} walkIn={walkIn} timezone="UTC" now={new Date()} pending={false} onAction={jest.fn()} />
    );
    const view = show(row('confirmed', at('06:00')));
    expect(screen.getByTestId('booking-row-move')).toBeTruthy();
    view.unmount();
    const past = show(row('confirmed', '2020-01-01T06:00:00Z'));
    expect(screen.queryByTestId('booking-row-move')).toBeNull();
    past.unmount();
    const waiting = show(row('hold', at('06:00')));
    expect(screen.queryByTestId('booking-row-move')).toBeNull();
    waiting.unmount();
    // A visit from the live queue is moved only by the queue.
    show(row('confirmed', at('06:00'), true));
    expect(screen.queryByTestId('booking-row-move')).toBeNull();
    expect(screen.getByText('Отменить')).toBeTruthy();
});

test('the client reads was and is and refuses in one tap; the history says who told them', async () => {
    const moved: BookingMoveDto = {
        old_start_at: at('06:00'), old_end_at: at('07:00'), start_at: at('09:00'), end_at: at('10:00'),
        staff_changed: true, old_staff_name: 'Айгуль', new_staff_name: 'Бермет', reason_code: 'other', reason_text: 'Ремонт зала',
    };
    const onRefuse = jest.fn();
    const card = show(<BookingMovedCard move={moved} timezone="UTC" refusing={false} onRefuse={onRefuse} />);
    expect(screen.getByText('Салон перенёс запись')).toBeTruthy();
    expect(screen.getByText('Айгуль → Бермет')).toBeTruthy();
    expect(screen.getByText('Причина: Ремонт зала')).toBeTruthy();
    fireEvent.press(screen.getByTestId('booking-moved-refuse'));
    expect(onRefuse).toHaveBeenCalledTimes(1);
    card.unmount();

    history = { ...history, events: [{
        id: 'e', at: at('01:00'), kind: 'moved', actor_role: 'manager', actor_name: 'Бек', via: 'cabinet', reason_code: 'mistake', reason_text: null,
        old_start_at: at('06:00'), new_start_at: at('09:00'), old_staff_name: 'Айгуль', new_staff_name: 'Бермет', client_told: true,
    } as never] };
    show(<BookingHistorySection bookingId="b-1" timezone="UTC" />);
    expect(await screen.findByText('Айгуль → Бермет')).toBeTruthy();
    expect(screen.getByText(/Записали по ошибке · клиента предупредили сами/)).toBeTruthy();
});

test('every text has its three languages', () => {
    const keys = Object.keys(bookingHistoryRu).filter((key) => /^bookingMove/.test(key)) as (keyof typeof bookingHistoryRu)[];
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) expect(new Set([bookingHistoryRu[key], bookingHistoryKy[key], bookingHistoryEn[key]]).size).toBe(3);
});
