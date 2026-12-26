import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import { ExplicitScheduleEditor } from '../../../screens/manageStaff/ExplicitScheduleEditor';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined) }));
jest.mock('../../../lib/supabase', () => ({ supabase: { from: jest.fn(), auth: { getSession: jest.fn() } } }));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => {
    const { useEffect } = jest.requireActual('react');
    return { useNavigation: () => ({ navigate: mockNavigate }), useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) };
});

const mockConfirm = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));

// The first test pays for loading the screen's modules on a busy machine.
jest.setTimeout(20_000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

const BRANCH = '11111111-1111-4111-8111-111111111111';
const TODAY = '2026-12-16'; // a Wednesday
const hours = { intervals: [{ start: '10:00', end: '19:00' }], breaks: [] };
const off = { intervals: [], breaks: [] };
/** Monday to Friday, as Aigul of B-013 works. */
const WEEK = { '1': hours, '2': hours, '3': hours, '4': hours, '5': hours, '6': off, '7': off };

/** The hours of the branch, the same on the named days (0 is Sunday); closed on the others. */
const openOn = (days: number[], start: string, end: string) => [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day_of_week: day, intervals: days.includes(day) ? [{ start, end }] : [], breaks: [] }));

type Draft = Record<string, unknown>;
let weekDraft: Draft;
let failDraft: boolean;
let branchHours: unknown[];
let post: jest.Mock;

const SCHEDULE = '/api/staff/staff-1/schedule';

beforeEach(() => {
    jest.clearAllMocks();
    mockConfirm.mockResolvedValue(true);
    weekDraft = { revision: 4, days: WEEK, branchId: BRANCH, source: 'week' };
    failDraft = false;
    branchHours = openOn([0, 1, 2, 3, 4, 5, 6], '09:00', '21:00');
    post = jest.fn(async () => ({ ok: true, data: { ok: true } }));
    api.mockImplementation(async (endpoint: string, options?: { method?: string; body?: unknown }) => {
        if (endpoint.includes('/time-off')) return { ok: true, data: { today: TODAY, items: [] } };
        if (endpoint.startsWith('/api/branches/')) return { ok: true, data: { schedule: branchHours } };
        if (endpoint === SCHEDULE && options?.method === 'POST') return post(JSON.parse(String(options.body)));
        if (endpoint.includes('draftKind=week')) {
            if (failDraft) throw Object.assign(new Error('boom'), { status: 500 });
            return { ok: true, data: weekDraft };
        }
        if (endpoint.includes('draftKind=day')) return { ok: true, data: { revision: 4, days: { day: hours }, branchId: BRANCH, source: 'week' } };
        return {
            ok: true,
            data: {
                revision: 4, timezone: 'Asia/Bishkek', today: TODAY,
                days: [{ date: TODAY, branch_id: BRANCH, tz: 'Asia/Bishkek', source: 'week', ...hours }],
            },
        };
    });
});

const renderEditor = () => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <ExplicitScheduleEditor bizId="biz-1" staffId="staff-1" branches={[{ id: BRANCH, name: 'Центр' }]} homeBranchId={BRANCH} />
    </QueryClientProvider>,
);
const openWeek = () => screen.findByTestId('schedule-edit-1', undefined, { timeout: 5000 });
const dayRow = (day: string) => within(screen.getByTestId(`schedule-edit-${day}`));
/** The tick «работает» of a day. */
const tickDay = (day: string) => fireEvent.press(dayRow(day).getByRole('checkbox'));
/** Sets the time of a field in the open clock. */
const pick = (field: string, hour: number) => {
    fireEvent.press(screen.getByLabelText(field));
    fireEvent(screen.getByTestId('native-date-time-picker'), 'change', { type: 'set' }, new Date(2000, 0, 1, hour, 0));
    fireEvent.press(screen.getByTestId('picker-done'));
};
const fillFromBranch = (rows: unknown[]) => {
    const previous = api.getMockImplementation()!;
    api.mockImplementation(async (endpoint: string, options?: Parameters<typeof apiRequest>[1]) => (
        endpoint.startsWith('/api/branches/') ? { ok: true, data: { schedule: rows } } : previous(endpoint, options)
    ));
    fireEvent.press(screen.getByText('Заполнить по часам филиала'));
};

describe('ExplicitScheduleEditor (B-013: the app could wipe a master\'s week)', () => {
    test('opens with the week in force; unchanged there is nothing to save', async () => {
        renderEditor();
        await openWeek();
        expect(within(screen.getByTestId('schedule-edit-5')).getByText('10:00')).toBeTruthy();
        expect(within(screen.getByTestId('schedule-edit-6')).getByText('Выходной')).toBeTruthy();
        // The master's own branch is not named under every day of the list.
        expect(screen.queryByText('Центр')).toBeNull();
        fireEvent.press(screen.getByText('Сохранить график'));
        expect(mockConfirm).not.toHaveBeenCalled();
        expect(post).not.toHaveBeenCalled();
    });

    test('adding Saturday keeps Monday to Friday', async () => {
        renderEditor();
        await openWeek();
        fillFromBranch([0, 1, 2, 3, 4, 5, 6].map((day) => ({ day_of_week: day, intervals: day ? hours.intervals : [], breaks: [] })));
        await waitFor(() => expect(within(screen.getByTestId('schedule-edit-6')).getByText('10:00')).toBeTruthy());
        fireEvent.press(screen.getByText('Сохранить график'));
        await waitFor(() => expect(post).toHaveBeenCalledWith({
            kind: 'week', from: TODAY, branchId: BRANCH, expectedRevision: 4, days: { ...WEEK, '6': hours },
        }));
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Сохранить обычный график?', variant: 'default' }));
        expect(await screen.findByText('Обычный график сохранён.')).toBeTruthy();
    });

    describe('a master without a schedule', () => {
        const unset = (rows: unknown[]) => {
            weekDraft = { revision: 0, days: { '1': off, '2': off, '3': off, '4': off, '5': off, '6': off, '7': off }, branchId: null, source: 'unconfigured' };
            const previous = api.getMockImplementation()!;
            api.mockImplementation(async (endpoint: string, options?: Parameters<typeof apiRequest>[1]) => {
                if (endpoint.startsWith('/api/branches/')) return { ok: true, data: { schedule: rows } };
                if (endpoint === SCHEDULE && !options?.method) {
                    return { ok: true, data: { revision: 0, timezone: 'Asia/Bishkek', today: TODAY, days: [{ date: TODAY, branch_id: null, tz: 'Asia/Bishkek', source: 'unconfigured', ...off }] } };
                }
                return previous(endpoint, options);
            });
        };

        test('is offered the hours of the branch, saved in one press and without a question', async () => {
            unset([0, 1, 2, 3, 4, 5, 6].map((day) => ({ day_of_week: day, intervals: day ? hours.intervals : [], breaks: [] })));
            renderEditor();
            await openWeek();
            expect(screen.getByText('Часы филиала: Пн–Сб 10:00–19:00 · Вс выходной')).toBeTruthy();
            // Two empty weeks of days and the only branch are not shown above the form.
            expect(screen.queryByText('График не задан')).toBeNull();
            expect(screen.queryByText('Центр')).toBeNull();
            fireEvent.press(screen.getByTestId('schedule-offer-save'));
            await waitFor(() => expect(post).toHaveBeenCalledWith({
                kind: 'week', from: TODAY, branchId: BRANCH, expectedRevision: 0, days: { ...WEEK, '6': hours },
            }));
            expect(mockConfirm).not.toHaveBeenCalled();
        });

        test('a changed offer is saved by the button under the days', async () => {
            unset([0, 1, 2, 3, 4, 5, 6].map((day) => ({ day_of_week: day, intervals: day ? hours.intervals : [], breaks: [] })));
            renderEditor();
            await openWeek();
            tickDay('6');
            expect(screen.queryByTestId('schedule-offer-save')).toBeNull();
            fireEvent.press(screen.getByText('Сохранить график'));
            await waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({ days: WEEK })));
            expect(mockConfirm).not.toHaveBeenCalled();
        });

        test('a branch without hours: the empty week with its hint', async () => {
            unset([]);
            renderEditor();
            await openWeek();
            expect(screen.getByText('График не задан: отметьте рабочие дни и укажите часы.')).toBeTruthy();
            expect(screen.queryByTestId('schedule-offer-save')).toBeNull();
        });
    });

    describe('the days as on the website: a tick, the hours under the name', () => {
        test('a ticked day takes the hours of a working one; «На другие дни» copies the hours with the break', async () => {
            const short = { intervals: [{ start: '10:00', end: '15:00' }], breaks: [{ start: '12:00', end: '13:00' }] };
            weekDraft = { ...weekDraft, days: { ...WEEK, '1': short } };
            renderEditor();
            await openWeek();
            tickDay('7');
            expect(dayRow('7').getByText('15:00')).toBeTruthy();
            tickDay('7');
            expect(dayRow('7').getByText('Выходной')).toBeTruthy();

            fireEvent.press(screen.getByLabelText('Понедельник: Скопировать на другие дни'));
            const panel = within(screen.getByTestId('schedule-copy'));
            expect(panel.getByText('Скопировать часы (Понедельник) на:')).toBeTruthy();
            expect(panel.queryByLabelText('Понедельник')).toBeNull();
            fireEvent.press(panel.getByText('Скопировать'));
            expect(screen.getByTestId('schedule-copy')).toBeTruthy();
            fireEvent.press(panel.getByText('Будни'));
            fireEvent.press(panel.getByLabelText('Пятница'));
            fireEvent.press(panel.getByLabelText('Суббота'));
            fireEvent.press(panel.getByText('Скопировать'));
            expect(screen.queryByTestId('schedule-copy')).toBeNull();
            fireEvent.press(screen.getByText('Сохранить график'));
            await waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({
                days: { '1': short, '2': short, '3': short, '4': short, '5': hours, '6': short, '7': off },
            })));
        });

        test('a break and more hours come only when asked for; the first hours have no cross', async () => {
            renderEditor();
            await openWeek();
            expect(dayRow('1').queryByLabelText('Понедельник: Удалить')).toBeNull();
            fireEvent.press(screen.getByLabelText('Понедельник: Добавить перерыв'));
            fireEvent.press(screen.getByText('Сохранить график'));
            expect(await screen.findByText('Укажите время начала и окончания.')).toBeTruthy();
            fireEvent.press(screen.getByLabelText('Понедельник: Перерыв: Удалить'));
            fireEvent.press(screen.getByLabelText('Понедельник: Добавить ещё часы'));
            expect(screen.getByLabelText('Понедельник (1): Удалить')).toBeTruthy();
            fireEvent.press(screen.getByLabelText('Понедельник (2): Удалить'));
            // As it was: nothing to save.
            fireEvent.press(screen.getByText('Сохранить график'));
            expect(mockConfirm).not.toHaveBeenCalled();
            expect(post).not.toHaveBeenCalled();
        });

        test('the hours of the branch are named where they differ; days outside them are refused with the way to them', async () => {
            branchHours = openOn([1, 2, 3, 4], '10:00', '19:00').map((row) => (row.day_of_week === 1 ? { ...row, intervals: [{ start: '12:00', end: '18:00' }] } : row));
            renderEditor();
            await openWeek();
            expect(await dayRow('1').findByText('Филиал: 12:00–18:00')).toBeTruthy();
            expect(dayRow('2').queryByText(/Филиал/)).toBeNull();
            expect(dayRow('5').getByText('Филиал закрыт')).toBeTruthy();
            expect(dayRow('6').getByText('Филиал закрыт')).toBeTruthy();
            tickDay('6');
            fireEvent.press(screen.getByText('Сохранить график'));
            expect(await screen.findByText('Филиал закрыт в эти дни: Пт, Сб. Сначала откройте его часы или сделайте эти дни выходными. Часы выходят за часы филиала: Пн.')).toBeTruthy();
            expect(mockConfirm).not.toHaveBeenCalled();
            expect(post).not.toHaveBeenCalled();
            fireEvent.press(screen.getByText('Настроить часы филиала'));
            expect(mockNavigate).toHaveBeenCalledWith('ManageBranchSchedule', { bizId: 'biz-1', branchId: BRANCH, branchName: 'Центр' });
        });

        test('a date and a cycle are checked against the branch too', async () => {
            branchHours = openOn([1, 2, 4, 5], '12:00', '14:00');
            renderEditor();
            await openWeek();
            fireEvent.press(screen.getByText('Конкретный день'));
            await screen.findByTestId('schedule-edit-day');
            expect(await dayRow('day').findByText('Филиал закрыт')).toBeTruthy();
            pick('Рабочий день: Окончание: 19:00', 18);
            fireEvent.press(screen.getByText('Сохранить'));
            expect(await screen.findByText('Филиал в этот день закрыт — сначала откройте его часы.')).toBeTruthy();
            expect(screen.getByText('Настроить часы филиала')).toBeTruthy();
            fireEvent.press(screen.getByText('Обычный график'));
            await openWeek();
            fireEvent.press(screen.getByText('Сменный'));
            await screen.findByTestId('cycle-preview');
            expect(screen.queryByText(/^Филиал/)).toBeNull();
            fireEvent.press(screen.getByText('Сохранить график'));
            expect(await screen.findByText('Часы не помещаются в часы филиала ни в один день недели: День 1, День 2.')).toBeTruthy();
            expect(post).not.toHaveBeenCalled();
        });
    });

    test('a removed working day is named; a declined question saves nothing', async () => {
        mockConfirm.mockResolvedValue(false);
        renderEditor();
        await openWeek();
        tickDay('1');
        tickDay('3');
        fireEvent.press(screen.getByText('Сохранить график'));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            title: 'Убрать рабочие дни?',
            message: expect.stringContaining('Станут выходными: Пн, Ср. Клиенты не смогут записаться на эти дни.'),
            variant: 'danger',
        })));
        expect(post).not.toHaveBeenCalled();
    });

    test('a week with no working days is asked about separately', async () => {
        renderEditor();
        await openWeek();
        ['1', '2', '3', '4', '5'].forEach(tickDay);
        fireEvent.press(screen.getByText('Сохранить график'));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            title: 'Сохранить график без рабочих дней?',
            message: expect.stringContaining('Станут выходными: Пн, Вт, Ср, Чт, Пт.'),
        })));
    });

    test('a week that could not be read cannot be saved, only read again', async () => {
        failDraft = true;
        renderEditor();
        expect(await screen.findByText('Не удалось загрузить обычный график.', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('Сохранить график')).toBeNull();
        expect(screen.queryByTestId('schedule-edit-1')).toBeNull();
        failDraft = false;
        fireEvent.press(screen.getByText('Повторить'));
        await openWeek();
        expect(screen.getByText('Сохранить график')).toBeTruthy();
    });

    test('a half-read week counts as not read', async () => {
        weekDraft = { ...weekDraft, days: { '6': hours } };
        renderEditor();
        expect(await screen.findByText('Не удалось загрузить обычный график.', undefined, { timeout: 5000 })).toBeTruthy();
    });

    test('one day opens with its hours, and making it a day off is asked about', async () => {
        renderEditor();
        await openWeek();
        fireEvent.press(screen.getByText('Конкретный день'));
        const day = await screen.findByTestId('schedule-edit-day');
        expect(within(day).getByText('10:00')).toBeTruthy();
        tickDay('day');
        fireEvent.press(screen.getByText('Сохранить'));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Сделать 16.12.2026 выходным?' })));
        await waitFor(() => expect(post).toHaveBeenCalledWith({ kind: 'day', from: TODAY, branchId: BRANCH, expectedRevision: 4, days: { day: off } }));
    });

    test('a planned week is listed, opens for editing and says when it will override an edit (B-011)', async () => {
        weekDraft = { ...weekDraft, planned: [{ from: '2027-02-01', branchId: BRANCH, days: { ...WEEK, '1': off } }] };
        renderEditor();
        await openWeek();
        const planned = within(screen.getByTestId('planned-week-2027-02-01'));
        expect(planned.getByText('С 01.02.2027: другой график')).toBeTruthy();
        expect(planned.getByText('Пн выходной · Вт–Пт 10:00–19:00 · Сб–Вс выходной')).toBeTruthy();
        expect(screen.queryByText(/он уже запланирован/)).toBeNull();

        tickDay('2');
        expect(screen.getByText(/С 01\.02\.2027 начнёт действовать другой график, он уже запланирован/)).toBeTruthy();
        fireEvent.press(screen.getByText('Сохранить график'));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('будут работать только до 01.02.2027') })));
        await screen.findByText('Обычный график сохранён.');

        fireEvent.press(await screen.findByText('Открыть'));
        expect(within(screen.getByTestId('schedule-edit-1')).getByText('Выходной')).toBeTruthy();
        tickDay('5');
        fireEvent.press(screen.getByText('Сохранить график'));
        await waitFor(() => expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2027-02-01', days: { ...WEEK, '1': off, '5': off } })));
        expect(await screen.findByText('График сохранён. Он начнёт действовать с 01.02.2027.')).toBeTruthy();
    });

    describe('shift cycles (step 7)', () => {
        const switchToCycle = async () => {
            await openWeek();
            fireEvent.press(screen.getByText('Сменный'));
            await screen.findByTestId('cycle-preview');
        };

        test('2/2 from yesterday is saved from today with the same phase, after one question', async () => {
            renderEditor();
            await switchToCycle();
            // The hours of the first working weekday, two days on and two off.
            expect(within(screen.getByTestId('schedule-edit-1')).getByText('10:00')).toBeTruthy();
            expect(within(screen.getByTestId('schedule-edit-3')).getByText('Выходной')).toBeTruthy();
            expect(screen.queryByTestId('schedule-edit-5')).toBeNull();
            fireEvent.press(within(screen.getByTestId('cycle-start')).getByLabelText('Назад'));
            expect(await screen.findByText('Дни считаются от этой даты. Новый график начнёт действовать сегодня.')).toBeTruthy();
            expect(screen.getByLabelText('16.12: работает')).toBeTruthy();
            expect(screen.getByLabelText('17.12: выходной')).toBeTruthy();
            fireEvent.press(screen.getByText('Сохранить график'));
            await waitFor(() => expect(post).toHaveBeenCalledWith({
                kind: 'week', from: TODAY, branchId: BRANCH, expectedRevision: 4, cycleLength: 4,
                days: { '1': hours, '2': off, '3': off, '4': hours },
            }));
            expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
                title: 'Сохранить сменный график?',
                message: expect.stringContaining('Дней в цикле: 4. День 1 — 15.12.2026'),
            }));
        });

        test('an own cycle grows a day at a time; the new day is a day off', async () => {
            renderEditor();
            await switchToCycle();
            fireEvent.press(screen.getByText('Свой цикл'));
            fireEvent.press(screen.getByLabelText('Больше дней в цикле'));
            expect(within(await screen.findByTestId('schedule-edit-5')).getByText('Выходной')).toBeTruthy();
            fireEvent.press(within(screen.getByTestId('cycle-start')).getByLabelText('Вперёд'));
            fireEvent.press(screen.getByText('Сохранить график'));
            await waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({
                from: '2026-12-17', cycleLength: 5, days: { '1': hours, '2': hours, '3': off, '4': off, '5': off },
            })));
        });

        test('a cycle in force opens as a cycle (asked for with cycles=1); a planned one is summed up', async () => {
            weekDraft = {
                revision: 4, days: { '1': hours, '2': hours, '3': off, '4': off }, branchId: BRANCH, source: 'week', cycleLength: 4, cycleStart: '2026-12-15',
                planned: [{ from: '2027-02-01', branchId: BRANCH, days: { '1': hours, '2': hours, '3': hours, '4': off, '5': off, '6': off }, cycleLength: 6 }],
            };
            renderEditor();
            await screen.findByTestId('cycle-preview', undefined, { timeout: 5000 });
            expect(api.mock.calls.some(([endpoint]) => endpoint.includes('draftKind=week') && endpoint.includes('cycles=1'))).toBe(true);
            expect(within(screen.getByTestId('planned-week-2027-02-01')).getByText('Сменный 3/3 10:00–19:00')).toBeTruthy();
            // Day 1 is the latest first working day not after today: the 15th.
            expect(within(screen.getByTestId('cycle-start')).getByLabelText('15.12.2026')).toBeTruthy();
            fireEvent.press(screen.getByText('Сохранить график'));
            expect(post).not.toHaveBeenCalled();
            fireEvent.press(screen.getByText('По дням недели'));
            expect(await screen.findByTestId('schedule-edit-7')).toBeTruthy();
        });
    });

    test('a picked day off is a day off, a vacation is «Не работает»', async () => {
        const closed = (date: string, time_off_kind: string) => ({ date, branch_id: BRANCH, tz: 'Asia/Bishkek', source: 'absence', time_off_kind, ...off });
        const previous = api.getMockImplementation()!;
        api.mockImplementation(async (endpoint: string, options?: Parameters<typeof apiRequest>[1]) => (
            endpoint === SCHEDULE && !options?.method
                ? { ok: true, data: { revision: 4, timezone: 'Asia/Bishkek', today: TODAY, days: [closed('2026-12-16', 'day_off'), closed('2026-12-17', 'absence')] } }
                : previous(endpoint, options)
        ));
        weekDraft = { ...weekDraft, days: { '1': hours, '2': hours, '3': hours, '4': hours, '5': hours, '6': hours, '7': hours } };
        renderEditor();
        await openWeek();
        expect(screen.getAllByText('Выходной')).toHaveLength(1);
        expect(screen.getAllByText('Не работает')).toHaveLength(1);
    });

    test('a refused week lists the client, the service and the full count; a row opens the booking (B-011)', async () => {
        post.mockRejectedValue(Object.assign(new Error('Есть записи клиентов.'), {
            status: 409,
            details: {
                ok: false, error: 'conflict', message: 'Есть записи клиентов.', total: 23,
                details: [{
                    id: 'b-1', start_at: '2026-12-21T05:00:00Z', end_at: '2026-12-21T06:00:00Z', timezone: 'Asia/Bishkek', client_name: 'Айгуль', staff_name: 'Азиз',
                    services: [{ name_ru: 'Стрижка', name_ky: null, name_en: null }, { name_ru: 'Укладка', name_ky: null, name_en: null }],
                }],
            },
        }));
        renderEditor();
        await openWeek();
        tickDay('1');
        fireEvent.press(screen.getByText('Сохранить график'));
        const row = await screen.findByText('21.12.2026 11:00 · Айгуль');
        expect(screen.getByText('Стрижка, Укладка')).toBeTruthy();
        expect(screen.getByText(/Показаны первые 1 из 23/)).toBeTruthy();
        // A changed week is not a closed day.
        expect(screen.queryByTestId('schedule-close-later')).toBeNull();
        fireEvent.press(row);
        expect(mockNavigate).toHaveBeenCalledWith('ManageBookingDetails', { bizId: 'biz-1', tz: 'Asia/Bishkek', bookingId: 'b-1', move: true });
        // The change is still in the form after a look at the booking.
        expect(within(screen.getByTestId('schedule-edit-1')).getByText('Выходной')).toBeTruthy();
    });

    test('a refused absence lists the visits too', async () => {
        const previous = api.getMockImplementation()!;
        api.mockImplementation(async (endpoint: string, options?: Parameters<typeof apiRequest>[1]) => {
            if (!endpoint.includes('/time-off') || options?.method !== 'POST') return previous(endpoint, options);
            throw Object.assign(new Error('На эти даты уже есть записи клиентов.'), {
                status: 409,
                details: { error: 'conflict', total: 1, details: [{ id: 'b-2', start_at: '2026-12-16T05:00:00Z', timezone: 'Asia/Bishkek', client_name: null, staff_name: null, services: [{ name_ru: 'Маникюр' }] }] },
            });
        });
        renderEditor();
        await openWeek();
        fireEvent.press(screen.getByText('Проверить отсутствие'));
        fireEvent.press(await screen.findByText('Подтвердить отсутствие'));
        expect(await screen.findByText('16.12.2026 11:00 · Клиент')).toBeTruthy();
        expect(screen.getByText('Маникюр')).toBeTruthy();
        expect(screen.getByText(/Решите по ним сейчас или закройте дни и решите позже/)).toBeTruthy();
        expect(screen.queryByText(/из 1/)).toBeNull();
    });

    /** The time-off route: `answers` in order, the last one stays; returns the bodies sent. */
    const answerAbsences = (...answers: (() => unknown)[]) => {
        const previous = api.getMockImplementation()!;
        const bodies: unknown[] = [];
        api.mockImplementation(async (endpoint: string, options?: Parameters<typeof apiRequest>[1]) => {
            if (!endpoint.includes('/time-off') || options?.method !== 'POST') return previous(endpoint, options);
            bodies.push(JSON.parse(String(options.body)));
            return (answers.length > 1 ? answers.shift()! : answers[0])();
        });
        return bodies;
    };
    const refuse = (details: object) => () => { throw Object.assign(new Error('m'), { status: 409, details: { ok: false, message: 'm', ...details } }); };
    const booked = { error: 'conflict', total: 1, details: [{ id: 'b-2', start_at: '2026-12-16T05:00:00Z', timezone: 'Asia/Bishkek', client_name: 'Айгуль', services: [] }] };

    test('several days: the screen says before the confirmation how a started absence ends early', async () => {
        renderEditor();
        await openWeek();
        fireEvent.press(screen.getByText('Проверить отсутствие'));
        expect(await screen.findByText(/мы сначала покажем их/)).toBeTruthy();
        expect(screen.queryByText(/до его первого дня включительно/)).toBeNull();
        fireEvent.press(screen.getAllByLabelText('Вперёд').at(-1)!);
        fireEvent.press(await screen.findByText('Проверить отсутствие'));
        expect(await screen.findByText(/до его первого дня включительно/)).toBeTruthy();
    });

    test('days with bookings can be closed at once and decided later', async () => {
        const bodies = answerAbsences(refuse(booked), () => ({ ok: true, data: { openBookings: 3 } }));
        renderEditor();
        await openWeek();
        fireEvent.press(screen.getByText('Проверить отсутствие'));
        expect(screen.queryByTestId('schedule-close-later')).toBeNull();
        fireEvent.press(await screen.findByText('Подтвердить отсутствие'));
        fireEvent.press(await screen.findByTestId('schedule-close-later'));
        expect(await screen.findByText(/Осталось решить по записям: 3\./)).toBeTruthy();
        expect(bodies).toEqual([{ from: TODAY, to: TODAY, reason: '' }, { from: TODAY, to: TODAY, reason: '', closeWithBookings: true }]);
        expect(screen.queryByTestId('schedule-close-later')).toBeNull();
    });

    test('a group that already rests asks once, also when bookings come next; a declined question closes nothing', async () => {
        const bodies = answerAbsences(refuse({ error: 'day_off_occupied' }), refuse(booked), () => ({ ok: true, data: { openBookings: 1 } }));
        renderEditor();
        await openWeek();
        fireEvent.press(screen.getByText('Проверить отсутствие'));
        fireEvent.press(await screen.findByText('Подтвердить отсутствие'));
        fireEvent.press(await screen.findByTestId('schedule-close-later'));
        expect(await screen.findByText(/Осталось решить по записям: 1\./)).toBeTruthy();
        expect(mockConfirm).toHaveBeenCalledTimes(1);
        expect(bodies).toEqual([
            { from: TODAY, to: TODAY, reason: '' }, { from: TODAY, to: TODAY, reason: '', confirmOverRule: true },
            { from: TODAY, to: TODAY, reason: '', confirmOverRule: true, closeWithBookings: true },
        ]);
        mockConfirm.mockResolvedValue(false);
        bodies.length = 0;
        const again = answerAbsences(refuse({ error: 'day_off_occupied' }));
        fireEvent.press(screen.getByText('Проверить отсутствие'));
        fireEvent.press(await screen.findByText('Подтвердить отсутствие'));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(2));
        expect(again).toEqual([{ from: TODAY, to: TODAY, reason: '' }]);
    });

    test('one date made a day off over bookings closes as an absence of that day', async () => {
        post.mockImplementation(refuse(booked));
        const bodies = answerAbsences(() => ({ ok: true, data: { openBookings: 1 } }));
        renderEditor();
        await openWeek();
        fireEvent.press(screen.getByText('Конкретный день'));
        await screen.findByTestId('schedule-edit-day');
        tickDay('day');
        fireEvent.press(screen.getByText('Сохранить'));
        fireEvent.press(await screen.findByTestId('schedule-close-later'));
        expect(await screen.findByText(/Осталось решить по записям: 1\./)).toBeTruthy();
        expect(bodies).toEqual([{ from: TODAY, to: TODAY, reason: '', closeWithBookings: true }]);
    });

    test('a refused save names the visits without internal numbers (an answer without names)', async () => {
        post.mockRejectedValue(Object.assign(new Error('Есть записи клиентов.'), {
            status: 409, details: { details: [{ id: 'abcdef12-0000', start_at: '2026-12-21T05:00:00Z' }] },
        }));
        renderEditor();
        await openWeek();
        tickDay('1');
        fireEvent.press(screen.getByText('Сохранить график'));
        expect(await screen.findByText(/21\.12\.2026 11:00/)).toBeTruthy();
        expect(screen.queryByText(/abcdef12/)).toBeNull();
    });
});

describe('«Выйти раньше» (20261231340100)', () => {
    test('a started absence ends early after one confirmation; the rest is marked', async () => {
        const sick = { id: 'sick', date_from: '2026-12-14', date_to: '2026-12-20', reason: 'больничный', created_at: null, cancelled_at: null, kind: 'absence' };
        let items: unknown[] = [sick];
        const patches: unknown[] = [];
        const previous = api.getMockImplementation()!;
        api.mockImplementation(async (endpoint: string, options?: Parameters<typeof apiRequest>[1]) => {
            if (!endpoint.includes('/time-off')) return previous(endpoint, options);
            if (options?.method === 'PATCH') {
                patches.push(JSON.parse(String(options.body)));
                items = [{ ...sick, date_to: '2026-12-15', ended_early: true }];
                return { ok: true, data: { ok: true } };
            }
            return { ok: true, data: { today: TODAY, items } };
        });
        renderEditor();
        fireEvent.press(await screen.findByTestId('absence-end-early', undefined, { timeout: 5000 }));
        expect(screen.queryByText('Отменить отсутствие')).toBeNull();
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            title: 'Выйти раньше', confirmLabel: 'Да, выходит сегодня', message: expect.stringContaining('отсутствие закончится вчера'),
        })));
        expect(await screen.findByText('Мастер работает с сегодняшнего дня. Запись открыта.')).toBeTruthy();
        expect(patches).toEqual([{ id: 'sick', endEarly: true }]);
        expect(await screen.findByText('Закончено раньше')).toBeTruthy();
        expect(screen.queryByTestId('absence-end-early')).toBeNull();
    });
});
