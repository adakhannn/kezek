/**
 * The live queue's client logic (docs/WALK_IN_QUEUE.md): parsing the board, the call timer, the account contact
 * rule, the routes and headers of the commands, and the error texts. Who is next and which buttons a ticket has
 * is shared with the website (packages/shared-client/src/queueBoard.test.ts).
 */
import { ApiError } from '@shared-client/api';
import { AHEAD_UNKNOWN, NOTHING_AHEAD } from '@shared-client/queueBoard';

import { createTranslate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { STAFF_ID_HEADER } from '../../../lib/staffSelectionStorage';
import { supabase } from '../../../lib/supabase';
import { bizHeaders } from '../../../screens/manage/assistant/assistantApi';
import { accountClient } from '../../../screens/queue/AddToQueueSheet';
import {
    addToQueue,
    callNextInQueue,
    callTimedOut,
    markQueueAttendance,
    parseQueueBoard,
    queueErrorMessage,
    readManagedDayAhead,
    readStaffDayAhead,
    runQueueAction,
} from '../../../screens/queue/queueApi';
import { shiftLabel } from '../../../screens/queue/QueueStaffCard';
import { shiftCloseNotes } from '../../../screens/queue/shiftCloseNotes';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));

const api = jest.mocked(apiRequest);
const ENTRY = '11111111-1111-4111-8111-111111111111';
const NEXT = '22222222-2222-4222-8222-222222222222';
const MASTER = { kind: 'staff', staffId: 'st', bizId: 'biz' } as const;
const t = createTranslate('ru');

const entry = (status: string, extra: Record<string, unknown> = {}) => ({
    id: `${status}-id`, status, booking_id: 'b', staff_id: 's1', start_at: '2026-12-04T08:40:00Z', end_at: '2026-12-04T09:10:00Z',
    joined_at: '2026-12-04T08:00:00Z', services: [{ id: 'svc', name_ru: 'Стрижка' }], ...extra,
});

beforeEach(() => {
    api.mockReset();
    (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: { user: { id: 'user-1' } } } });
});

describe('the board', () => {
    test('called and serving tickets come first, waiting keep their order; a missing settings block reads as off', () => {
        const board = parseQueueBoard({
            queue_day: '2026-12-04',
            staff: [{
                staff_id: 's1', name: 'Азамат', working_today: true, shift: 'open',
                entries: [entry('waiting', { id: 'w1' }), entry('serving'), entry('waiting', { id: 'w2' }), entry('done'), entry('called')],
            }, { name: 'no id' }],
        });
        expect(board.settings.mode).toBe('off');
        expect(board.staff).toHaveLength(1);
        expect(board.staff[0].entries.map((row) => row.id)).toEqual(['serving-id', 'called-id', 'w1', 'w2']);
    });

    test('an answer of an older server: the master takes the queue, no delay, no bookings around, nobody to put back', () => {
        const board = parseQueueBoard({ staff: [{ staff_id: 's1', name: 'Азамат', working_today: true, shift: 'open', entries: [] }] });
        expect(board.staff[0]).toMatchObject({ accepts: true, delay_min: null, day_end: null, bookings: [], recent: [] });
    });

    test('the bookings around the queue and who can be put back come with the master; broken rows are dropped', () => {
        const booking = { id: 'b1', start_at: '2026-12-04T09:00:00Z', end_at: '2026-12-04T09:30:00Z', status: 'confirmed', client_name: 'Айгуль' };
        const [member] = parseQueueBoard({
            staff: [{
                staff_id: 's1', name: 'Азамат', working_today: true, shift: 'open', entries: [],
                accepts: false, delay_min: 15, day_end: '2026-12-04T13:00:00Z',
                bookings: [booking, { id: 'b2' }, null],
                recent: [entry('skipped', { return_until: '2026-12-04T10:00:00Z' }), { id: 'broken' }],
            }],
        }).staff;
        expect(member).toMatchObject({ accepts: false, delay_min: 15, day_end: '2026-12-04T13:00:00Z', bookings: [booking] });
        expect(member.recent.map((row) => row.id)).toEqual(['skipped-id']);
    });

    test('settings keep the null radius («без проверки») and unknown modes are off', () => {
        expect(parseQueueBoard({ settings: { mode: 'clients', join_radius_m: null }, staff: [] }).settings)
            .toEqual({ mode: 'clients', max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: null, requires_shift: true, shifts: true });
        expect(parseQueueBoard({ settings: { mode: 'weird' }, staff: [] }).settings.mode).toBe('off');
        expect(parseQueueBoard({ settings: { mode: 'staff', shifts: false }, staff: [] }).settings.shifts).toBe(false);
    });

    test('shift line', () => {
        expect(shiftLabel({ working_today: true, shift: 'open' })?.key).toBe('queue.shift.open');
        expect(shiftLabel({ working_today: true, shift: 'closed' })?.key).toBe('queue.shift.closed');
        expect(shiftLabel({ working_today: true, shift: null })?.key).toBe('queue.shift.notOpen');
        expect(shiftLabel({ working_today: false, shift: null })?.key).toBe('queue.shift.notWorking');
    });

    test('without «Финансы» nobody opens a shift, so none is asked for', () => {
        expect(shiftLabel({ working_today: true, shift: null }, false)).toBeNull();
        expect(shiftLabel({ working_today: false, shift: null }, false)?.key).toBe('queue.shift.notWorking');
    });

    test('the call timer: «Не подошёл?» after call_timeout_min, restarted by «Подождать ещё»', () => {
        const called = { ...entry('called'), called_at: '2026-12-04T09:00:00Z' } as never;
        expect(callTimedOut(called, 5, new Date('2026-12-04T09:04:59Z'))).toBe(false);
        expect(callTimedOut(called, 5, new Date('2026-12-04T09:05:00Z'))).toBe(true);
        expect(callTimedOut(called, 5, new Date('2026-12-04T09:06:00Z'), new Date('2026-12-04T09:05:30Z').getTime())).toBe(false);
        expect(callTimedOut(entry('waiting') as never, 5, new Date('2030-01-01T00:00:00Z'))).toBe(false);
    });
});

describe('commands', () => {
    test('the reception acts by the ticket, the master by the staff card header', async () => {
        api.mockResolvedValue({ ok: true, data: { entry: entry('called'), changed: true, moved: true, conflict: null } });
        await runQueueAction({ kind: 'reception' }, ENTRY, 'call');
        expect(api).toHaveBeenLastCalledWith(`/api/dashboard/queue/${ENTRY}/call`, { method: 'POST' });
        await runQueueAction({ kind: 'reception' }, ENTRY, 'remove', { reason_code: 'mistake' });
        expect(api).toHaveBeenLastCalledWith(`/api/dashboard/queue/${ENTRY}/remove`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason_code: 'mistake' }),
        });
        await runQueueAction(MASTER, ENTRY, 'call');
        expect(api).toHaveBeenLastCalledWith(`/api/staff/queue/${ENTRY}/call`, { method: 'POST', headers: { [STAFF_ID_HEADER]: 'st' } });
        await runQueueAction({ kind: 'reception' }, ENTRY, 'return');
        expect(api).toHaveBeenLastCalledWith(`/api/dashboard/queue/${ENTRY}/return`, { method: 'POST' });
        await runQueueAction(MASTER, ENTRY, 'return');
        expect(api).toHaveBeenLastCalledWith(`/api/staff/queue/${ENTRY}/return`, { method: 'POST', headers: { [STAFF_ID_HEADER]: 'st' } });
    });

    test('«Позвать следующего» names the one on the screen, «Готово, следующий» also ends the visit that is going on', async () => {
        api.mockResolvedValue({ ok: true, data: { entry: entry('called'), changed: true, moved: true, conflict: null } });
        await callNextInQueue({ kind: 'reception' }, 'st', { entryId: NEXT, finishId: null });
        expect(api).toHaveBeenLastCalledWith('/api/dashboard/queue/staff/st/call-next', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entry_id: NEXT }),
        });
        const result = await callNextInQueue(MASTER, 'st', { entryId: NEXT, finishId: ENTRY });
        expect(api).toHaveBeenLastCalledWith('/api/staff/queue/call-next', {
            method: 'POST', headers: { 'Content-Type': 'application/json', [STAFF_ID_HEADER]: 'st' }, body: JSON.stringify({ entry_id: NEXT, finish_id: ENTRY }),
        });
        expect(result).toMatchObject({ changed: true, moved: true, conflict: null, overHours: false });
    });

    test('the booking in the way and an end after the working day come through', async () => {
        const conflict = { booking_id: 'b1', start_at: '2026-12-04T09:00:00Z', end_at: '2026-12-04T09:30:00Z', walk_in: false, kind: 'upcoming', client_name: 'Айгуль' };
        api.mockResolvedValueOnce({ ok: true, data: { entry: entry('called'), changed: true, moved: false, conflict } });
        expect((await runQueueAction({ kind: 'reception' }, ENTRY, 'call')).conflict).toEqual(conflict);
        api.mockResolvedValueOnce({ ok: true, data: { entry: entry('serving'), changed: true, moved: false, conflict: null, over_hours: true } });
        expect(await runQueueAction({ kind: 'reception' }, ENTRY, 'start')).toMatchObject({ conflict: null, overHours: true });
    });

    test('a booking by time: the salon says both, the master only «Пришёл», in the business of the card', async () => {
        api.mockResolvedValue({ ok: true });
        await markQueueAttendance({ kind: 'reception' }, 'b1', false);
        expect(api).toHaveBeenLastCalledWith('/api/bookings/b1/mark-attendance', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attended: false }),
        });
        await markQueueAttendance(MASTER, 'b1', true);
        expect(api).toHaveBeenLastCalledWith('/api/bookings/b1/mark-own-visit', { method: 'POST', headers: bizHeaders('biz') });
    });

    test('adding sends an Idempotency-Key, only filled fields, and the staff card for the master', async () => {
        api.mockResolvedValue({ ok: true, data: { entry: entry('waiting'), replayed: false } });
        await addToQueue({ actor: { kind: 'reception' }, body: { branch_id: 'br', staff_id: null, service_ids: ['svc'], client_id: 'u', client_phone: '+996555', client_email: null } });
        const [path, init] = api.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
        expect(path).toBe('/api/dashboard/queue');
        expect(init.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
        expect(JSON.parse(init.body as string)).toEqual({ branch_id: 'br', service_ids: ['svc'], client_id: 'u', client_phone: '+996555' });

        await addToQueue({ actor: { kind: 'staff', staffId: 'st' }, body: { service_ids: ['svc'], client_name: null, client_phone: null } });
        const [staffPath, staffInit] = api.mock.calls[1] as [string, RequestInit & { headers: Record<string, string> }];
        expect(staffPath).toBe('/api/staff/queue');
        expect(staffInit.headers[STAFF_ID_HEADER]).toBe('st');
        expect(JSON.parse(staffInit.body as string)).toEqual({ service_ids: ['svc'] });
    });

    const AHEAD = { waiting: 2, booked: 3, nextAt: '2026-12-04T09:30:00Z' };
    const aheadRow = { waiting: 2, booked_ahead: 3, next_booking_at: AHEAD.nextAt };

    test('the master who closes the shift reads who is still ahead with the own queue; without an answer that is said', async () => {
        api.mockRejectedValueOnce(new Error('offline'));
        await expect(readStaffDayAhead('st')).resolves.toEqual(AHEAD_UNKNOWN);
        api.mockResolvedValueOnce({ ok: true, data: { settings: { mode: 'staff' }, staff: [{ staff_id: 'st', entries: [], ahead: aheadRow }] } });
        await expect(readStaffDayAhead('st')).resolves.toEqual(AHEAD);
        expect(api).toHaveBeenLastCalledWith('/api/staff/queue', { headers: { [STAFF_ID_HEADER]: 'st' }, timeoutMs: 6_000 });
    });

    test('the owner who closes the shift of a master asks about that master alone', async () => {
        api.mockResolvedValueOnce({ ok: true, data: aheadRow });
        await expect(readManagedDayAhead('st')).resolves.toEqual(AHEAD);
        expect(api).toHaveBeenLastCalledWith('/api/dashboard/queue/staff/st', { timeoutMs: 6_000 });
        api.mockRejectedValueOnce(new Error('HTTP 404'));
        await expect(readManagedDayAhead('st')).resolves.toEqual(AHEAD_UNKNOWN);
    });

    test('what closing the shift means for the clients', () => {
        const online = 'Новые клиенты уже не смогут записаться к вам на сегодня.';
        expect(shiftCloseNotes(NOTHING_AHEAD, t, 'Asia/Bishkek', 'own')).toBe(online);
        expect(shiftCloseNotes(NOTHING_AHEAD, t, 'Asia/Bishkek', 'master')).toBe('Новые клиенты уже не смогут записаться к этому мастеру на сегодня.');
        expect(shiftCloseNotes(AHEAD_UNKNOWN, t, 'Asia/Bishkek', 'own'))
            .toBe(`${online}\n\nНе удалось проверить, кто ещё ждёт и записан на сегодня. Посмотрите записи, прежде чем закрывать.`);
        expect(shiftCloseNotes({ ...AHEAD, waiting: 0, booked: 1 }, t, 'Asia/Bishkek', 'own'))
            .toBe(`${online}\n\nВпереди ещё 1 запись, ближайшая в 15:30: с закрытием смены она не отменится, клиент придёт.`);
        expect(shiftCloseNotes({ ...NOTHING_AHEAD, serving: true }, t, 'Asia/Bishkek', 'own'))
            .toBe(`Визит ещё идёт. Сначала нажмите «Готово», иначе его услуга не попадёт в эту смену.\n\n${online}`);
        expect(shiftCloseNotes(AHEAD, t, 'Asia/Bishkek', 'own')).toBe(`${online}\n\nВ очереди 2 человека: с закрытием смены их места отменятся.\n\n`
            + 'Впереди ещё 3 записи, ближайшая в 15:30: с закрытием смены они не отменятся, клиенты придут.');
    });
});

describe('texts and rules', () => {
    test('the server message of a queue refusal is shown; codes and internal failures are not', () => {
        const full = new ApiError('Слишком много ждущих', 409, { ok: false, error: 'walk_in_full', message: 'Слишком много ждущих' });
        expect(queueErrorMessage(full, 'запасной', t)).toBe('Слишком много ждущих');
        const bare = new ApiError('walk_in_full', 409, { ok: false, error: 'walk_in_full' });
        expect(queueErrorMessage(bare, 'запасной', t)).not.toBe('walk_in_full');
        const internal = new ApiError('Не удалось', 500, { ok: false, error: 'internal', message: 'Не удалось' });
        expect(queueErrorMessage(internal, 'запасной', t)).toBe(t('cabinet.error.unavailable'));
    });

    test('an account goes with the contact it was found by', () => {
        const user = { id: 'u', full_name: 'Айгуль', phone: '+996555000111', email: 'a@b.kg' };
        expect(accountClient(user, ' A@B.kg ')).toEqual({ client_id: 'u', client_email: 'A@B.kg' });
        expect(accountClient(user, '0555 000 111')).toEqual({ client_id: 'u', client_phone: '0555 000 111' });
        expect(accountClient(user, 'Айгуль')).toEqual({ client_id: 'u', client_phone: '+996555000111' });
        expect(accountClient({ ...user, phone: null }, 'Айгуль')).toEqual({ client_id: 'u', client_email: 'a@b.kg' });
    });
});
