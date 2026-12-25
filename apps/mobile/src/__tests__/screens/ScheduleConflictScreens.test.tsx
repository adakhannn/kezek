import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../lib/api';
import BranchScheduleScreen from '../../screens/manage/catalog/BranchScheduleScreen';
import { StaffTransferPanel } from '../../screens/manageStaff/StaffDetailSections';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined) }));
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: jest.fn() }) }));
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.setTimeout(20_000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const refusal = (message: string, details: object) => Object.assign(new Error(message), { status: 409, details: { ok: false, error: 'conflict', message, ...details } });
const booking = {
    id: 'b-1', start_at: '2026-12-21T05:00:00Z', end_at: null, timezone: 'Asia/Bishkek', client_name: 'Айгуль', staff_name: 'Азиз',
    services: [{ name_ru: 'Стрижка', name_ky: null, name_en: null }],
};
const wrap = (node: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);
const opened = { bizId: 'biz-1', tz: 'Asia/Bishkek', bookingId: 'b-1', move: true };

beforeEach(() => jest.clearAllMocks());

test('branch hours stopped by bookings list them with the master', async () => {
    api.mockImplementation(async (endpoint: string) => {
        if (endpoint.endsWith('/schedule')) throw refusal('Новые часы конфликтуют с записями клиентов.', { details: [booking], total: 1 });
        return { ok: true, data: { schedule: [] } };
    });
    const props = { route: { key: 'k', name: 'x', params: { bizId: 'biz-1', branchId: 'branch-1' } } } as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    wrap(<BranchScheduleScreen {...props} />);
    fireEvent.press(await screen.findByTestId('branch-schedule-save'));
    fireEvent.press(await screen.findByText('21.12.2026 11:00 · Айгуль'));
    expect(screen.getByText('Стрижка · Азиз')).toBeTruthy();
    expect(mockNavigate).toHaveBeenCalledWith('ManageBookingDetails', opened);
});

test('one button gives every day the hours of the first open one', async () => {
    let saved: { day_of_week: number; intervals: unknown[]; breaks: unknown[] }[] = [];
    api.mockImplementation(async (endpoint: string, init?: RequestInit) => {
        if (endpoint.endsWith('/schedule')) { saved = JSON.parse(String(init?.body)).schedule; return { ok: true }; }
        return { ok: true, data: { schedule: [{ day_of_week: 2, intervals: [{ start: '09:00', end: '19:00' }], breaks: [{ start: '13:00', end: '14:00' }] }] } };
    });
    const props = { route: { key: 'k', name: 'x', params: { bizId: 'biz-1', branchId: 'branch-1' } } } as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    wrap(<BranchScheduleScreen {...props} />);
    fireEvent.press(await screen.findByTestId('schedule-repeat'));
    expect(screen.queryByText('Закрыто')).toBeNull();
    // All days are the same: the button has nothing left to do.
    expect(screen.queryByTestId('schedule-repeat')).toBeNull();
    const said = 'Часы поставлены во все дни. Проверьте их и сохраните.';
    expect(screen.getByText(said)).toBeTruthy();
    fireEvent.press(screen.getByTestId('branch-schedule-save'));
    await waitFor(() => expect(saved).toHaveLength(7));
    for (const day of saved) expect(day).toMatchObject({ intervals: [{ start: '09:00', end: '19:00' }], breaks: [{ start: '13:00', end: '14:00' }] });
    // Saved: nothing is left to check.
    await waitFor(() => expect(screen.queryByText(said)).toBeNull());
});

test('a transfer stopped by bookings lists them; only a count when the names are not given', async () => {
    api.mockRejectedValueOnce(refusal('Перевод конфликтует с записями клиентов.', { details: [booking], total: 1 }));
    wrap(<StaffTransferPanel bizId="biz-1" staffId="s-1" currentBranchId="a" branches={[{ id: 'a', name: 'Центр' }, { id: 'b', name: 'Юг' }]} />);
    fireEvent.press(screen.getByText('Перевести сотрудника'));
    fireEvent.press(screen.getByText('Юг'));
    fireEvent.press(screen.getByText('Подтвердить перевод'));
    fireEvent.press(await screen.findByText('21.12.2026 11:00 · Айгуль'));
    expect(mockNavigate).toHaveBeenCalledWith('ManageBookingDetails', opened);

    api.mockRejectedValueOnce(refusal('Перевод конфликтует с записями клиентов.', { total: 4 }));
    fireEvent.press(screen.getByText('Подтвердить перевод'));
    expect(await screen.findByText('Всего таких записей: 4.')).toBeTruthy();
});

test('a transfer that moved the week lists the bookings left in the old branch and stays open (20261231340000)', async () => {
    api.mockResolvedValueOnce({ ok: true, data: { note: 'HOME_BRANCH_CHANGED_SCHEDULE_MOVED', moved_weeks: 1, details: [booking], total: 1 } });
    wrap(<StaffTransferPanel bizId="biz-1" staffId="s-1" currentBranchId="a" branches={[{ id: 'a', name: 'Центр' }, { id: 'b', name: 'Юг' }]} />);
    fireEvent.press(screen.getByText('Перевести сотрудника'));
    fireEvent.press(screen.getByText('Юг'));
    fireEvent.press(screen.getByText('Подтвердить перевод'));
    expect(await screen.findByText(/Эти записи остались в старом филиале/)).toBeTruthy();
    fireEvent.press(await screen.findByText('21.12.2026 11:00 · Айгуль'));
    expect(mockNavigate).toHaveBeenCalledWith('ManageBookingDetails', opened);
});
