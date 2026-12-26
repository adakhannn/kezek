/**
 * «График» of the team and the day card (schedule step 5): the week of every master on the same answer as the website
 * (GET /api/dashboard/schedule/week), a tap opens one day, «Не работает» is an absence with the bookings named first, a day
 * the master is away undoes the absence or ends it today. Nothing is written by opening a screen.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import ManageScheduleDayScreen from '../../../screens/manageSchedule/ManageScheduleDayScreen';
import ManageScheduleScreen from '../../../screens/manageSchedule/ManageScheduleScreen';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/webLinks', () => ({ openWebAsCurrentUser: jest.fn() }));
jest.mock('../../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined), refreshCurrentBusiness: jest.fn(async () => undefined) }));
const mockNavigate = jest.fn(); const mockPopTo = jest.fn();
let mockParams: Record<string, unknown> = {};
jest.mock('@react-navigation/native', () => {
    const { useEffect } = jest.requireActual('react');
    return {
        useNavigation: () => ({ navigate: mockNavigate, popTo: mockPopTo, goBack: jest.fn() }),
        useRoute: () => ({ params: mockParams }),
        useFocusEffect: (effect: () => void) => useEffect(effect, [effect]),
    };
});
const mockConfirm = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.setTimeout(20_000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const BASE = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };
const BRANCH = 'br-1';
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const TODAY = '2099-01-07'; // a Wednesday
const DATES = ['2099-01-05', '2099-01-06', '2099-01-07', '2099-01-08', '2099-01-09', '2099-01-10', '2099-01-11'];
const day = (date: string, extra: Record<string, unknown> = {}) => ({ date, branch_id: BRANCH, tz: 'Asia/Bishkek', source: 'week', intervals: [], breaks: [], ...extra });
const works = { intervals: [{ start: '10:00', end: '19:00' }] };

const WEEK = {
    today: TODAY, timezone: 'Asia/Bishkek', from: DATES[0], to: DATES[6], dates: DATES, branches: [{ id: BRANCH, name: 'Центр' }], daysOffSettings: true,
    staff: [
        { id: A, name: 'Айгуль', branchId: BRANCH, revision: 5, scheduleSet: true, days: DATES.map((date, index) =>
            index === 3 ? day(date, { source: 'absence', time_off_kind: 'absence' })
                : index === 4 ? day(date, { branch_closed: true, branch_closed_until: date })
                    : index === 5 ? day(date, { source: 'day', ...works })
                        : index === 6 ? day(date) : day(date, works)) },
        { id: B, name: 'Бермет', branchId: BRANCH, revision: 0, scheduleSet: false, days: DATES.map((date) => day(date, { source: 'unconfigured' })) },
    ],
};

type Call = { endpoint: string; method: string; body: unknown };
let calls: Call[] = [];
type Handler = (endpoint: string, method: string, body: unknown) => unknown;
function mockApi(handler: Handler) {
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        const method = options?.method ?? 'GET';
        const body = options?.body ? JSON.parse(String(options.body)) : undefined;
        calls.push({ endpoint, method, body });
        const result = handler(endpoint, method, body) ?? fallback(endpoint);
        if (result instanceof Error) throw result;
        return result as never;
    });
}
function fallback(endpoint: string) {
    if (endpoint.startsWith('/api/dashboard/schedule/week')) return { ok: true, data: WEEK };
    if (endpoint.startsWith('/api/bookings/to-decide')) return { ok: true, bookings: [], total: 0 };
    if (endpoint.includes('/branches/closures')) return { ok: true, data: { available: true, today: TODAY, items: [] } };
    if (endpoint.startsWith('/api/branches/')) return { ok: true, data: { schedule: [0, 1, 2, 3, 4, 5, 6].map((day_of_week) => ({ day_of_week, intervals: [{ start: '09:00', end: '21:00' }], breaks: [] })) } };
    return { ok: true, data: {} };
}
const httpError = (status: number, details: Record<string, unknown>) => Object.assign(new Error(String(details.message ?? 'x')), { status, details });
const writes = () => calls.filter((call) => call.method !== 'GET');

const renderScreen = (node: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);

beforeEach(() => {
    jest.clearAllMocks();
    calls = [];
    mockParams = { ...BASE };
    mockConfirm.mockResolvedValue(true);
});

describe('«График»', () => {
    test('a row per master, each day in its words; past and closed days do not open; opening writes nothing', async () => {
        mockApi(() => undefined);
        renderScreen(<ManageScheduleScreen />);
        const row = await screen.findByTestId(`team-row-${A}`, {}, { timeout: 5000 });
        expect(within(row).getByLabelText('Айгуль, Чт 08.01.2099: Не работает')).toBeTruthy();
        expect(within(row).getByLabelText('Айгуль, Пт 09.01.2099: Филиал закрыт')).toBeTruthy();
        expect(within(row).getByLabelText('Айгуль, Сб 10.01.2099: 10:00–19:00, изменено на этот день')).toBeTruthy();
        expect(within(row).getByLabelText('Айгуль, Вс 11.01.2099: Выходной')).toBeTruthy();
        expect(within(row).getByTestId(`team-cell-${DATES[0]}`).props.accessibilityState).toMatchObject({ disabled: true });
        expect(within(row).getByTestId(`team-cell-${DATES[4]}`).props.accessibilityState).toMatchObject({ disabled: true });
        expect(screen.getByTestId('team-week-range').props.children).toBe('05.01 — 11.01');
        expect(writes()).toEqual([]);
        expect(calls.some((call) => call.endpoint === '/api/dashboard/schedule/week')).toBe(true);
    });

    test('a tap opens the day card of that master; the name opens the master\'s schedule; «Задать график» too', async () => {
        mockApi(() => undefined);
        renderScreen(<ManageScheduleScreen />);
        const row = await screen.findByTestId(`team-row-${A}`, {}, { timeout: 5000 });
        fireEvent.press(within(row).getByTestId(`team-cell-${TODAY}`));
        expect(mockNavigate).toHaveBeenCalledWith('ManageScheduleDay', { ...BASE, staffId: A, staffName: 'Айгуль', date: TODAY, branchId: BRANCH });
        fireEvent.press(within(row).getByLabelText('Обычный график и отпуска: Айгуль'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffSchedule', { ...BASE, staffId: A, staffName: 'Айгуль' });
        expect(screen.queryByTestId(`team-set-${A}`)).toBeNull();
        fireEvent.press(screen.getByTestId(`team-set-${B}`));
        expect(mockNavigate).toHaveBeenCalledWith('ManageStaffSchedule', { ...BASE, staffId: B, staffName: 'Бермет' });
        expect(within(screen.getByTestId(`team-row-${B}`)).getByLabelText('Бермет, Ср 07.01.2099: График не задан')).toBeTruthy();
    });

    test('a booking to decide is in the red block and outlines its cell', async () => {
        mockApi((endpoint) => (endpoint.startsWith('/api/bookings/to-decide') ? { ok: true, total: 1, bookings: [{
            id: 'bk1', start_at: '2099-01-08T05:00:00Z', end_at: '2099-01-08T06:00:00Z', timezone: 'Asia/Bishkek', client_name: 'Нурия',
            staff_name: 'Айгуль', staff_id: A, services: [], branch_name: null, queue: false, can_move: true,
        }] } : undefined));
        renderScreen(<ManageScheduleScreen />);
        expect(await screen.findByLabelText('Айгуль, Чт 08.01.2099: Не работает, нужно решить по записям: 1', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Нурия', { exact: false })).toBeTruthy();
    });

    test('weeks move by seven days; «Настройки выходных» and closing a branch are under the week', async () => {
        mockApi(() => undefined);
        renderScreen(<ManageScheduleScreen />);
        await screen.findByTestId(`team-row-${A}`, {}, { timeout: 5000 });
        fireEvent.press(screen.getByLabelText('Следующая неделя'));
        await waitFor(() => expect(calls.some((call) => call.endpoint === '/api/dashboard/schedule/week?from=2099-01-12')).toBe(true));
        fireEvent.press(screen.getByTestId('schedule-days-off-settings'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageDaysOff', BASE);
        expect(await screen.findByText('Закрыть филиал на даты', {}, { timeout: 5000 })).toBeTruthy();
    });

    test('a failed read says so with a retry, not an empty team', async () => {
        mockApi((endpoint) => (endpoint.startsWith('/api/dashboard/schedule/week') ? httpError(500, { ok: false, message: 'Не удалось загрузить данные.' }) : undefined));
        renderScreen(<ManageScheduleScreen />);
        expect(await screen.findByText('Не удалось загрузить график.', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('В команде пока нет мастеров.')).toBeNull();
    });
});

describe('the day card', () => {
    const snapshot = (days: object[]) => ({ ok: true, data: { revision: 5, timezone: 'Asia/Bishkek', today: TODAY, days } });
    const open = (date: string, days: object[], handler: Handler = () => undefined, extra: Record<string, unknown> = {}) => {
        mockParams = { ...BASE, staffId: A, staffName: 'Айгуль', date, branchId: BRANCH, ...extra };
        mockApi((endpoint, method, body) => handler(endpoint, method, body) ?? (endpoint.startsWith(`/api/staff/${A}/schedule`) ? snapshot(days) : undefined));
        return renderScreen(<ManageScheduleDayScreen />);
    };

    test('«Работает»: the hours of that date only, one save, back to «График» with what was saved', async () => {
        open(TODAY, [day(TODAY, works)]);
        expect(await screen.findByText('Сейчас: 10:00–19:00', {}, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByTestId('day-card-save'));
        await waitFor(() => expect(mockPopTo).toHaveBeenCalledWith('ManageSchedule', { ...BASE, notice: 'Изменения на 07.01.2099 сохранены.' }));
        expect(writes()).toEqual([{ endpoint: `/api/staff/${A}/schedule`, method: 'POST', body: {
            kind: 'day', from: TODAY, branchId: BRANCH, expectedRevision: 5, days: { day: { intervals: [{ start: '10:00', end: '19:00' }], breaks: [] } },
        } }]);
    });

    test('a day off starts with the branch hours of that weekday', async () => {
        open(TODAY, [day(TODAY)], (endpoint) => (endpoint === `/api/branches/${BRANCH}/schedule`
            ? { ok: true, data: { schedule: [{ day_of_week: 3, intervals: [{ start: '09:00', end: '18:00' }], breaks: [] }] } } : undefined));
        expect(await screen.findByText('Филиал работает: 09:00–18:00', {}, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByTestId('day-card-save'));
        await waitFor(() => expect(writes()).toHaveLength(1));
        expect(writes()[0].body).toMatchObject({ days: { day: { intervals: [{ start: '09:00', end: '18:00' }] } } });
    });

    test('a branch closed that weekday is named before saving, with the way to its hours', async () => {
        open(TODAY, [day(TODAY)], (endpoint) => (endpoint === `/api/branches/${BRANCH}/schedule`
            ? { ok: true, data: { schedule: [{ day_of_week: 1, intervals: [{ start: '09:00', end: '18:00' }], breaks: [] }] } } : undefined));
        expect(await screen.findByText('Филиал в этот день закрыт — сначала откройте его часы.', {}, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByText('Настроить часы филиала'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBranchSchedule', { bizId: BASE.bizId, bizName: BASE.bizName, branchId: BRANCH });
    });

    test('hours outside the branch are refused before saving', async () => {
        open(TODAY, [day(TODAY, works)], (endpoint) => (endpoint === `/api/branches/${BRANCH}/schedule`
            ? { ok: true, data: { schedule: [{ day_of_week: 3, intervals: [{ start: '12:00', end: '18:00' }], breaks: [] }] } } : undefined));
        expect(await screen.findByText('Филиал работает: 12:00–18:00', {}, { timeout: 5000 })).toBeTruthy();
        fireEvent.press(screen.getByTestId('day-card-save'));
        expect(await screen.findByText('Часы мастера должны быть внутри часов филиала: 12:00–18:00.')).toBeTruthy();
        expect(writes()).toEqual([]);
        expect(mockPopTo).not.toHaveBeenCalled();
    });

    test('another branch for that date only, chosen in the card', async () => {
        open(TODAY, [day(TODAY, works)], (endpoint) => (endpoint.endsWith('/schedule-context') ? { ok: true, data: {
            staff: { id: A, full_name: 'Айгуль', branch_id: BRANCH }, branches: [{ id: BRANCH, name: 'Центр' }, { id: 'br-2', name: 'Юг' }],
            business: { name: null, city: null },
        } } : undefined));
        fireEvent.press(await screen.findByText('Юг', {}, { timeout: 5000 }));
        fireEvent.press(screen.getByTestId('day-card-save'));
        await waitFor(() => expect(writes()).toHaveLength(1));
        expect(writes()[0].body).toMatchObject({ kind: 'day', from: TODAY, branchId: 'br-2' });
    });

    test('«Не работает» over bookings names them; «Закрыть и решить позже» closes the day and leaves them to decide', async () => {
        open(TODAY, [day(TODAY, works)], (endpoint, method, body) => {
            if (!endpoint.endsWith('/time-off') || method !== 'POST') return undefined;
            return (body as { closeWithBookings?: boolean }).closeWithBookings ? { ok: true, data: { openBookings: 1 } }
                : httpError(409, { ok: false, error: 'conflict', message: 'На эти даты есть записи клиентов.', details: [
                    { id: 'k1', start_at: '2099-01-07T05:00:00Z', end_at: null, timezone: 'Asia/Bishkek', client_name: 'Нурия', staff_name: 'Айгуль', services: [] },
                ], total: 1 });
        });
        fireEvent.press(await screen.findByText('Не работает', {}, { timeout: 5000 }));
        fireEvent.press(screen.getByTestId('day-card-save'));
        expect(await screen.findByText(/На эти даты есть записи клиентов. Решите по ним сейчас/, {}, { timeout: 5000 })).toBeTruthy();
        expect(mockNavigate).not.toHaveBeenCalled();
        fireEvent.press(screen.getByText('Закрыть и решить позже'));
        await waitFor(() => expect(mockPopTo).toHaveBeenCalledWith('ManageSchedule', { ...BASE, notice: 'Запись закрыта. Осталось решить по записям: 1. Они в блоке «Нужно решить».' }));
        expect(writes().map((call) => call.body)).toEqual([
            { from: TODAY, to: TODAY, reason: '' },
            { from: TODAY, to: TODAY, reason: '', closeWithBookings: true },
        ]);
    });

    test('«Вернуть обычный график» is offered only for a day changed by hand', async () => {
        open('2099-01-10', [day('2099-01-10', { source: 'day', ...works })]);
        fireEvent.press(await screen.findByText('Вернуть обычный график', {}, { timeout: 5000 }));
        fireEvent.press(screen.getByTestId('day-card-save'));
        await waitFor(() => expect(mockPopTo).toHaveBeenCalledWith('ManageSchedule', { ...BASE, notice: '10.01.2099 — снова обычный график.' }));
        expect(writes().map((call) => call.body)).toEqual([{ action: 'reset-day', from: '2099-01-10', expectedRevision: 5 }]);
    });

    test('an absence ahead is undone whole after one question', async () => {
        open('2099-01-08', [day('2099-01-08', { source: 'absence', time_off_kind: 'absence' })], (endpoint, method) => {
            if (!endpoint.endsWith('/time-off')) return undefined;
            return method === 'GET' ? { ok: true, data: { today: TODAY, items: [
                { id: 't1', date_from: '2099-01-08', date_to: '2099-01-09', reason: 'Больничный', created_at: null, cancelled_at: null, kind: 'absence' },
            ] } } : { ok: true, data: {} };
        });
        expect(await screen.findByText('Не работает с 08.01.2099 по 09.01.2099', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Больничный')).toBeTruthy();
        expect(screen.queryByTestId('day-card-save')).toBeNull();
        fireEvent.press(screen.getByTestId('day-card-undo'));
        await waitFor(() => expect(mockPopTo).toHaveBeenCalledWith('ManageSchedule', { ...BASE, notice: 'Отсутствие отменено. История сохранена.' }));
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'Вернётся всё: с 08.01.2099 по 09.01.2099.' }));
        expect(writes()).toEqual([{ endpoint: `/api/staff/${A}/time-off`, method: 'PATCH', body: { id: 't1' } }]);
    });

    test('an absence that has begun ends today with «Выйти раньше»; cancelling the question writes nothing', async () => {
        open(TODAY, [day(TODAY, { source: 'absence', time_off_kind: 'absence' })], (endpoint, method) => {
            if (!endpoint.endsWith('/time-off')) return undefined;
            return method === 'GET' ? { ok: true, data: { today: TODAY, items: [
                { id: 't2', date_from: '2099-01-01', date_to: '2099-01-20', reason: null, created_at: null, cancelled_at: null, kind: 'absence' },
            ] } } : { ok: true, data: {} };
        });
        mockConfirm.mockResolvedValueOnce(false);
        fireEvent.press(await screen.findByTestId('day-card-end-early', {}, { timeout: 5000 }));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
        expect(writes()).toEqual([]);
        fireEvent.press(screen.getByTestId('day-card-end-early'));
        await waitFor(() => expect(mockPopTo).toHaveBeenCalledWith('ManageSchedule', { ...BASE, notice: 'Мастер работает с сегодняшнего дня. Запись открыта.' }));
        expect(writes()).toEqual([{ endpoint: `/api/staff/${A}/time-off`, method: 'PATCH', body: { id: 't2', endEarly: true } }]);
    });
});
