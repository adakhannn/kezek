/** @jest-environment jsdom */
import type { DayOffCell, DayOffMasterBoard } from '@shared-client/dayOff';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import StaffDaysOff from '@/app/staff/schedule/StaffDaysOff';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    // A stable t, as the provider gives one.
    const value = { locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});
jest.mock('@/app/staff/staffSelectionContext', () => ({ useSelectedStaffId: () => 'staff-1' }));

const cell = (date: string, isoWeekday: number, patch: Partial<DayOffCell>): DayOffCell => ({
    date, isoWeekday: isoWeekday as DayOffCell['isoWeekday'], state: 'free', occupants: [], mine: null, bookingsCount: 0,
    canPick: false, canCancel: false, ...patch,
});

function board(patch: Partial<DayOffMasterBoard> = {}, next: DayOffCell[] | null = null): DayOffMasterBoard {
    return {
        enabled: true, mode: 'pick', quotaPerWeek: 1,
        window: {
            now: '2026-12-09T05:00:00Z', timeZone: 'Asia/Bishkek', today: '2026-12-09', currentWeekStart: '2026-12-07', nextWeekStart: '2026-12-14',
            opensAt: '2026-12-07T04:00:00Z', isOpen: true, freezesAt: '2026-12-13T18:00:00Z',
        },
        weeks: [
            { weekStart: '2026-12-07', editable: false, used: 0, group: null, days: [
                cell('2026-12-07', 1, { state: 'past' }),
                cell('2026-12-08', 2, { state: 'past' }),
                cell('2026-12-09', 3, { state: 'frozen' }),
                cell('2026-12-10', 4, { state: 'frozen', occupants: [{ staffId: 's3', name: 'Айгерим', kind: 'absence', branchId: null, branchName: null, forced: false }] }),
                cell('2026-12-11', 5, { state: 'frozen' }),
                cell('2026-12-12', 6, { state: 'not_working' }),
                cell('2026-12-13', 7, { state: 'not_working' }),
            ] },
            { weekStart: '2026-12-14', editable: true, used: 0,
                group: { key: 'b1,b2', branches: [{ id: 'b1', name: 'Центр' }, { id: 'b2', name: 'Юг' }], via: [{ staffId: 's2', name: 'Айбек' }] },
                days: next ?? [
                    cell('2026-12-14', 1, { state: 'free', canPick: true }),
                    cell('2026-12-15', 2, { state: 'taken', occupants: [{ staffId: 's2', name: 'Бека', kind: 'picked', branchId: 'b2', branchName: 'Юг', forced: false }] }),
                    cell('2026-12-16', 3, { state: 'has_bookings', bookingsCount: 2 }),
                    cell('2026-12-17', 4, { state: 'over_rule', occupants: [
                        { staffId: 's2', name: 'Бека', kind: 'picked', branchId: 'b2', branchName: 'Юг', forced: false },
                        { staffId: 's4', name: 'Азамат', kind: 'fixed', branchId: 'b1', branchName: 'Центр', forced: false },
                    ] }),
                    cell('2026-12-18', 5, { state: 'free', canPick: true }),
                    cell('2026-12-19', 6, { state: 'taken', occupants: [{ staffId: 's3', name: 'Айгерим', kind: 'absence', branchId: 'b2', branchName: 'Юг', forced: false }] }),
                    cell('2026-12-20', 7, { state: 'not_working' }),
                ] },
        ],
        ...patch,
    };
}

type Reply = { status: number; body: unknown };
let replies: Reply[] = [];
const fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
    void url; void init;
    const reply = replies.shift() ?? { status: 200, body: { ok: true, data: board() } };
    return { ok: reply.status < 400, status: reply.status, json: async () => reply.body } as Response;
});

beforeEach(() => {
    replies = [];
    fetchMock.mockClear();
    global.fetch = fetchMock as unknown as typeof fetch;
});

const ok = (data: unknown, status = 200): Reply => ({ status, body: { ok: true, data } });
const fail = (status: number, error: string, message = '', details?: unknown): Reply => ({ status, body: { ok: false, error, message, details } });
const row = (date: string) => document.querySelector(`li[data-date="${date}"]`) as HTMLElement;

test('shows every state of next week with names, branches and no absence reason', async () => {
    replies = [ok(board())];
    render(<StaffDaysOff />);
    expect(await screen.findByText('Выбрано 0 из 1')).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/staff/me/days-off');
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toEqual({ 'x-kezek-staff-id': 'staff-1' });
    expect(screen.getByText('Выбрать и изменить можно до конца воскресенья')).toBeTruthy();
    expect(screen.getByText('Общий выходной с филиалами: Центр, Юг')).toBeTruthy();
    expect(within(row('2026-12-14')).getByText('Свободно')).toBeTruthy();
    expect(within(row('2026-12-15')).getByText('Выбрал: Бека (Юг)')).toBeTruthy();
    expect(within(row('2026-12-16')).getByText('На этот день 2 записи')).toBeTruthy();
    expect(within(row('2026-12-16')).getByText('Попросите руководителя перенести записи, затем выберите день.')).toBeTruthy();
    expect(within(row('2026-12-17')).getByText('Перегрузка группы — решает руководитель')).toBeTruthy();
    expect(within(row('2026-12-17')).getByText('Выходной по графику: Азамат')).toBeTruthy();
    expect(within(row('2026-12-19')).getByText('Отсутствует: Айгерим')).toBeTruthy();
    expect(within(row('2026-12-20')).getByText('Нерабочий день')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Взять выходной' })).toHaveLength(2);
});

test('this week is read-only and says it is closed', async () => {
    replies = [ok(board())];
    render(<StaffDaysOff />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Эта неделя' }));
    expect(screen.getByText('Неделя закрыта. Изменения — через руководителя')).toBeTruthy();
    expect(within(row('2026-12-10')).getByText('Отсутствует: Айгерим')).toBeTruthy();
    expect(within(row('2026-12-09')).getByText('Неделя закрыта')).toBeTruthy();
    expect(within(row('2026-12-07')).getByText('Прошло')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Взять выходной' })).toBeNull();
});

test('before Monday 10:00 it tells when picking opens', async () => {
    const closed = board();
    closed.window = { ...closed.window, isOpen: false, opensAt: '2026-12-14T04:00:00Z' };
    replies = [ok(closed)];
    render(<StaffDaysOff />);
    expect(await screen.findByText('Выбор откроется пн, 14 декабря в 10:00')).toBeTruthy();
});

test('a fixed-mode master only reads', async () => {
    replies = [ok(board({ mode: 'fixed' }))];
    render(<StaffDaysOff />);
    expect(await screen.findByText('Выходные задаёт руководитель')).toBeTruthy();
    expect(screen.queryByText(/Выбрано/)).toBeNull();
});

test.each([
    [fail(503, 'service_unavailable', 'Выбор выходных пока недоступен.')],
    [fail(403, 'day_off_disabled', 'Выбор выходных в этом бизнесе выключен.')],
])('hides itself when the feature is off (%#)', async (reply) => {
    replies = [reply];
    const { container } = render(<StaffDaysOff />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(container.innerHTML).toBe(''));
});

test('a load failure offers a retry', async () => {
    replies = [fail(500, 'internal', 'Не удалось сохранить выходной. Изменения не применены.'), ok(board())];
    render(<StaffDaysOff />);
    fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Выбрано 0 из 1')).toBeTruthy();
});

async function pickMonday() {
    render(<StaffDaysOff />);
    await screen.findByText('Выбрано 0 из 1');
    fireEvent.click(within(row('2026-12-14')).getByRole('button', { name: 'Взять выходной' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Онлайн-запись к вам на этот день закроется. Отменить можно до конца воскресенья.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Взять выходной' }));
}

test('picks a day after the confirmation and reads the board again', async () => {
    const mine = board({}, [cell('2026-12-14', 1, { state: 'mine', canCancel: true, mine: { claimId: 'c1', source: 'self', forced: false } })]);
    mine.weeks[1].used = 1;
    replies = [ok(board()), ok({ claimId: 'c1', date: '2026-12-14', repeat: false, forced: false, frozen: false, groupBranchIds: [] }, 201), ok(mine)];
    await pickMonday();
    expect(await screen.findByText('Выходной ваш: пн, 14 декабря')).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/staff/me/days-off');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ date: '2026-12-14' });
    expect(await screen.findByText('Выбрано 1 из 1')).toBeTruthy();
    expect(within(row('2026-12-14')).getByText('Мой выходной')).toBeTruthy();
    expect(screen.getByText('Чтобы поменять день, отмените этот и выберите другой. Освободившийся день может занять коллега.')).toBeTruthy();
});

test('409 day_off_taken names the colleague and re-reads', async () => {
    replies = [ok(board()), fail(409, 'day_off_taken', 'Этот день уже занят: Бека.', {
        occupants: [{ staffId: 's2', name: 'Бека', kind: 'picked', branchId: 'b2', branchName: 'Юг', forced: false }],
    }), ok(board())];
    await pickMonday();
    expect(await screen.findByText('Этот день только что занял(а) Бека')).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
});

test('409 day_off_has_bookings lists the bookings', async () => {
    replies = [ok(board()), fail(409, 'day_off_has_bookings', 'На этот день уже есть запись. Попросите руководителя перенести её.', {
        bookings: [{ id: 'b1', startAt: '2026-12-14T04:00:00Z', endAt: '2026-12-14T05:00:00Z', serviceName: 'Стрижка', clientName: 'Айжан' }],
    }), ok(board())];
    await pickMonday();
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Попросите руководителя перенести записи, затем выберите день.')).toBeTruthy();
    expect(within(alert).getByText('10:00–11:00 · Стрижка · Айжан')).toBeTruthy();
});

test.each([
    ['day_off_frozen', undefined, 'Эта неделя уже закрыта. Изменить выходной может только руководитель.'],
    ['day_off_quota', { used: 1, quota: 1 }, 'На этой неделе выходные уже выбраны: 1 из 1.'],
    ['day_off_not_open', { opensAt: '2026-12-14T04:00:00Z' }, 'Выбор на эту неделю откроется пн, 14 декабря в 10:00.'],
    ['day_off_mode_fixed', undefined, 'Ваши выходные задаёт руководитель.'],
    ['day_off_not_working_day', undefined, 'В этот день вы не работаете по графику.'],
    ['day_off_past', undefined, 'Этот день уже прошёл.'],
    ['day_off_stale', undefined, 'График только что изменился. Обновите экран и попробуйте снова.'],
    ['day_off_busy', undefined, 'Сейчас много запросов. Повторите через несколько секунд.'],
    ['not_found', undefined, 'Выходной не найден. Экран обновлён.'],
    ['something_new', undefined, 'Текст сервера'],
    ['internal', undefined, 'Не удалось сохранить выходной. Попробуйте ещё раз.'],
])('%s shows the dictionary text by code', async (error, details, message) => {
    const serverText = error === 'something_new' ? 'Текст сервера' : error === 'internal' ? '' : 'server text';
    replies = [ok(board()), fail(error === 'day_off_busy' ? 503 : 409, error, serverText, details), ok(board())];
    await pickMonday();
    expect(await screen.findByText(message)).toBeTruthy();
});

test('cancels its own day after the confirmation', async () => {
    const mine = board({}, [cell('2026-12-14', 1, { state: 'mine', canCancel: true, mine: { claimId: 'c1', source: 'manager', forced: false } })]);
    replies = [ok(mine), ok({ claimId: 'c1', date: '2026-12-14' }), ok(board())];
    render(<StaffDaysOff />);
    expect(await screen.findByText('Назначено руководителем')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Отменить выходной' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отменить выходной' }));
    expect(await screen.findByText('Выходной пн, 14 декабря отменён')).toBeTruthy();
    expect(fetchMock.mock.calls[1][0]).toBe('/api/staff/me/days-off/c1/cancel');
});
