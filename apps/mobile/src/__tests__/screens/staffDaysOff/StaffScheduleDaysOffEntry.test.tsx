/**
 * «Выбрать выходной» on the master's schedule: shown only where the day-off feature answers; a 503
 * (not deployed) or 403 (off in the business) hides it instead of an error (day-off CONTRACT §4).
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';

import { apiRequest } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import StaffScheduleScreen from '../../../screens/StaffScheduleScreen';
import { businessWeekYmds } from '../../../utils/businessWeek';
import { staffCard, staffCardsQuery } from '../../staffCards';
import { createTestQueryClient } from '../../testQueryClient';
import { httpError, masterBoard } from '../dayOffFixtures';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'test-user-id' } }) }));
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const TZ = 'Asia/Bishkek';
const monday = businessWeekYmds(0, TZ)[0];

function branchesQuery() {
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'order']) builder[method] = jest.fn(() => builder);
    builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [{ id: 'home', name: 'Центр' }], error: null }).then(resolve);
    return builder;
}

function mockServer(daysOff: unknown) {
    (supabase.from as jest.Mock).mockImplementation((table: string) => (table === 'staff'
        ? staffCardsQuery([staffCard({ id: 'staff-1', biz_id: 'biz-1', branch: { id: 'home', name: 'Центр' }, business: { id: 'biz-1', name: 'Low Fade', tz: TZ } })])
        : branchesQuery()));
    api.mockImplementation(async (endpoint: string) => {
        if (endpoint === '/api/staff/me/days-off') {
            if (daysOff instanceof Error) throw daysOff;
            return daysOff as never;
        }
        return { ok: true, data: { days: [{ date: monday, intervals: [{ start: '09:00', end: '18:00' }], breaks: [], branch_id: 'home', source: 'week' }] } } as never;
    });
}

const renderScreen = () => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <StaffScheduleScreen />
    </QueryClientProvider>,
);

beforeEach(() => {
    jest.clearAllMocks();
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
});

test('the entry shows the quota and opens «Выходные» as this card', async () => {
    mockServer({ ok: true, data: masterBoard() });
    renderScreen();
    const entry = await screen.findByTestId('staff-schedule-days-off', {}, { timeout: 5000 });
    expect(screen.getByText('Выбрать выходной')).toBeTruthy();
    expect(screen.getByText('Выбрано 0 из 1')).toBeTruthy();
    fireEvent.press(entry);
    expect(mockNavigate).toHaveBeenCalledWith('StaffDaysOff', { staffId: 'staff-1' });
});

test('a fixed-mode master sees «Выходные задаёт руководитель» on the entry', async () => {
    mockServer({ ok: true, data: masterBoard({ mode: 'fixed' }) });
    renderScreen();
    expect(await screen.findByText('Выходные задаёт руководитель', {}, { timeout: 5000 })).toBeTruthy();
});

test.each([
    ['503 (not deployed)', httpError(503, 'service_unavailable')],
    ['403 day_off_disabled', httpError(403, 'day_off_disabled')],
])('%s hides the entry, the schedule stays', async (_label, error) => {
    mockServer(error);
    renderScreen();
    expect(await screen.findByTestId(`schedule-day-${monday}`, {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByTestId('staff-schedule-days-off')).toBeNull();
    expect(screen.queryByText('Не удалось загрузить выходные')).toBeNull();
});
