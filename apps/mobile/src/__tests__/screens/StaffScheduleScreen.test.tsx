import React from 'react';
import { render, screen, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';

import StaffScheduleScreen from '../../screens/StaffScheduleScreen';
import { dayFromEffective } from '../../screens/staffSchedule/useStaffScheduleData';
import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { businessWeekYmds, isoWeekdayOfYmd } from '../../utils/businessWeek';
import { staffCard, staffCardsQuery } from '../staffCards';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'test-user-id' } }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const from = supabase.from as jest.Mock;
const TZ = 'Asia/Bishkek';
const week = businessWeekYmds(0, TZ);
const lastDay = businessWeekYmds(1, TZ)[6];

type Builder = Record<'select' | 'eq' | 'gte' | 'lt' | 'order', jest.Mock> & { then: (resolve: (value: unknown) => unknown) => Promise<unknown> };
function query(result: { data: unknown; error: Error | null }): Builder {
    const builder = {} as Builder;
    for (const method of ['select', 'eq', 'gte', 'lt', 'order'] as const) builder[method] = jest.fn(() => builder);
    builder.then = (resolve) => Promise.resolve(result).then(resolve);
    return builder;
}

function mockTables() {
    from.mockImplementation((table: string) => {
        if (table === 'staff') {
            return staffCardsQuery([staffCard({ id: 'staff-1', biz_id: 'biz-1', branch: { id: 'home', name: 'Центр' }, business: { id: 'biz-1', name: 'Low Fade', tz: TZ } })]);
        }
        if (table === 'branches') return query({ data: [{ id: 'home', name: 'Центр' }, { id: 'other', name: 'Юг' }], error: null });
        throw new Error(`unexpected table ${table}`);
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

describe('StaffScheduleScreen (S3)', () => {
    test('this week and next in the business zone, with the card in the header', async () => {
        mockTables();
        api.mockResolvedValue({ ok: true, data: { revision: 3, timezone: TZ, today: week[0], days: [
            { date: week[0], intervals: [{ start: '09:00', end: '18:00' }], breaks: [{ start: '13:00', end: '14:00' }], branch_id: 'home', tz: TZ, source: 'week' },
            { date: week[1], intervals: [{ start: '10:00', end: '16:00' }], breaks: [], branch_id: 'other', tz: TZ, source: 'day' },
            { date: week[2], intervals: [], breaks: [], branch_id: null, tz: TZ, source: 'week' },
            { date: week[3], intervals: [], breaks: [], branch_id: null, tz: TZ, source: 'absence' },
            { date: week[5], intervals: [], breaks: [], branch_id: 'home', tz: TZ, source: 'week', branch_closed: true, branch_closed_until: week[6], branch_closed_note: 'Ремонт' },
        ] } });

        renderScreen();

        const monday = await screen.findByTestId(`schedule-day-${week[0]}`);
        expect(within(monday).getByText('09:00–18:00')).toBeTruthy();
        expect(within(monday).getByText('Перерыв: 13:00–14:00')).toBeTruthy();
        expect(within(monday).getByText('Филиал: Центр')).toBeTruthy();
        expect(within(screen.getByTestId(`schedule-day-${week[1]}`)).getByText('Временный филиал: Юг')).toBeTruthy();
        expect(within(screen.getByTestId(`schedule-day-${week[2]}`)).getByText('Выходной')).toBeTruthy();
        expect(within(screen.getByTestId(`schedule-day-${week[3]}`)).getByText('Не работает')).toBeTruthy();
        expect(within(screen.getByTestId(`schedule-day-${week[4]}`)).getByText('График не задан')).toBeTruthy();
        // A closed branch is not the master's day off: the reason and the last day are shown.
        const closed = within(screen.getByTestId(`schedule-day-${week[5]}`));
        expect(closed.getByText('Филиал закрыт')).toBeTruthy();
        expect(closed.getByText(/^Филиал закрыт по .+ включительно$/)).toBeTruthy();
        expect(closed.getByText('Ремонт')).toBeTruthy();
        expect(screen.getByText('Текущая неделя')).toBeTruthy();
        expect(screen.getByText('Следующая неделя')).toBeTruthy();
        expect(api).toHaveBeenCalledWith(`/api/staff/me/schedule?from=${week[0]}&to=${lastDay}`, { headers: { 'x-kezek-staff-id': 'staff-1' } });
        expect(isoWeekdayOfYmd(week[0])).toBe(1);
    });

    test('a failure is an error, not an empty schedule', async () => {
        mockTables();
        api.mockRejectedValue(Object.assign(new Error('down'), { status: 500 }));

        renderScreen();

        expect(await screen.findByText('Не удалось загрузить расписание')).toBeTruthy();
    });
});

describe('dayFromEffective', () => {
    test('maps the sources to what the master sees', () => {
        const base = { date: '2026-11-23', breaks: [], branch_id: null };
        expect(dayFromEffective({ ...base, intervals: [{ start: '09:00', end: '10:00' }], source: 'week' }).kind).toBe('working');
        expect(dayFromEffective({ ...base, intervals: [], source: 'day' }).kind).toBe('off');
        // B-011: a day off the master picked is a day off, not an absence; an older server says neither.
        expect(dayFromEffective({ ...base, intervals: [], source: 'absence', time_off_kind: 'day_off' }).kind).toBe('off');
        expect(dayFromEffective({ ...base, intervals: [], source: 'absence', time_off_kind: 'absence' }).kind).toBe('absence');
        expect(dayFromEffective({ ...base, intervals: [], source: 'absence' }).kind).toBe('absence');
        expect(dayFromEffective({ ...base, intervals: [], source: 'unconfigured' }).kind).toBe('unconfigured');
    });
});
