/** «Нужно решить» in the app (docs/EXPLICIT_STAFF_SCHEDULES.md): the same list and ways out as on the website. */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import BookingsToDecideSection from '../../components/BookingsToDecideSection';
import { bookingHistoryEn } from '../../i18n/dictionaries/bookingHistory.en';
import { bookingHistoryKy } from '../../i18n/dictionaries/bookingHistory.ky';
import { bookingHistoryRu } from '../../i18n/dictionaries/bookingHistory.ru';
import { apiRequest } from '../../lib/api';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const booking = {
    id: 'b-1', start_at: '2026-12-21T05:00:00Z', end_at: '2026-12-21T06:00:00Z', timezone: 'Asia/Bishkek', client_name: 'Айгуль', staff_name: 'Азиз',
    staff_id: 's1', branch_name: 'Центр', queue: false, can_move: true, services: [{ name_ru: 'Стрижка', name_ky: null, name_en: null }],
};
let list: object;
beforeEach(() => {
    jest.clearAllMocks();
    list = { ok: true, bookings: [booking, { ...booking, id: 'b-2', queue: true, can_move: false }], total: 23 };
    api.mockImplementation(async (url) => (String(url).startsWith('/api/bookings/to-decide') ? list : { ok: true }) as never);
});
const show = (staffId?: string) => render(
    <QueryClientProvider client={createTestQueryClient()}><BookingsToDecideSection bizId="biz-1" timezone="UTC" staffId={staffId} /></QueryClientProvider>,
);

test('shows who, when and what; a row opens the booking, «Перенести» opens the move', async () => {
    show();
    expect(await screen.findByText('Нужно решить (23)')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/api/bookings/to-decide?biz_id=biz-1');
    expect(screen.getAllByText(/11:00/)).toHaveLength(2);
    expect(screen.getByText('Айгуль · Стрижка · Азиз')).toBeTruthy();
    expect(screen.getByText('Показаны первые 2 из 23.')).toBeTruthy();
    // A walk-in has no time to move and is settled on the queue screen.
    expect(screen.queryByTestId('to-decide-move-b-2')).toBeNull();
    expect(screen.queryByTestId('to-decide-cancel-b-2')).toBeNull();
    fireEvent.press(screen.getByTestId('to-decide-b-1'));
    expect(mockNavigate).toHaveBeenLastCalledWith('ManageBookingDetails', { bizId: 'biz-1', tz: 'Asia/Bishkek', bookingId: 'b-1' });
    fireEvent.press(screen.getByTestId('to-decide-move-b-1'));
    expect(mockNavigate).toHaveBeenLastCalledWith('ManageBookingDetails', { bizId: 'biz-1', tz: 'Asia/Bishkek', bookingId: 'b-1', move: true });
});

test('a cancellation asks for the reason, then the list is read again', async () => {
    show();
    fireEvent.press(await screen.findByTestId('to-decide-cancel-b-1'));
    expect(api).toHaveBeenCalledTimes(1);
    list = { ok: true, bookings: [], total: 0 };
    fireEvent.press(screen.getByTestId('cancel-reason-master_unavailable'));
    fireEvent.press(screen.getByTestId('cancel-reason-submit'));
    await waitFor(() => expect(screen.queryByTestId('bookings-to-decide')).toBeNull());
    expect(api.mock.calls.some(([url, init]) => String(url).includes('b-1') && init?.method === 'POST')).toBe(true);
});

test('the list of one master does not repeat the name; an empty one draws nothing', async () => {
    list = { ok: true, bookings: [booking], total: 1 };
    const view = show('s1');
    expect(await screen.findByText('Айгуль · Стрижка')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/api/bookings/to-decide?biz_id=biz-1&staff_id=s1');
    view.unmount();
    list = { ok: true, bookings: [], total: 0 };
    const { toJSON } = show();
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    expect(toJSON()).toBeNull();
});

test('every language has the texts', () => {
    for (const key of Object.keys(bookingHistoryRu).filter((name) => name.startsWith('toDecide.')) as (keyof typeof bookingHistoryRu)[]) {
        expect([bookingHistoryRu[key], bookingHistoryKy[key], bookingHistoryEn[key]].every(Boolean)).toBe(true);
    }
});
