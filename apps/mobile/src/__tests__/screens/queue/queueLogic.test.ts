/**
 * The live queue's client logic (docs/WALK_IN_QUEUE.md): parsing the board, the ticket buttons by state, the
 * call timer, the account contact rule, the routes and headers of the commands, and the error texts.
 */
import { ApiError } from '@shared-client/api';

import { createTranslate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { STAFF_ID_HEADER } from '../../../lib/staffSelectionStorage';
import { supabase } from '../../../lib/supabase';
import { accountClient } from '../../../screens/queue/AddToQueueSheet';
import {
    addToQueue,
    callNextInQueue,
    callTimedOut,
    parseQueueBoard,
    queueErrorMessage,
    readStaffQueueWaiting,
    runQueueAction,
    waitingCount,
} from '../../../screens/queue/queueApi';
import { entryActions, shiftLabel } from '../../../screens/queue/QueueStaffCard';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));

const api = jest.mocked(apiRequest);
const ENTRY = '11111111-1111-4111-8111-111111111111';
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
        expect(waitingCount(board)).toBe(3);
    });

    test('settings keep the null radius («без проверки») and unknown modes are off', () => {
        expect(parseQueueBoard({ settings: { mode: 'clients', join_radius_m: null }, staff: [] }).settings)
            .toEqual({ mode: 'clients', max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: null, requires_shift: true });
        expect(parseQueueBoard({ settings: { mode: 'weird' }, staff: [] }).settings.mode).toBe('off');
    });

    test('buttons by state; the master has no «Убрать»', () => {
        expect(entryActions('waiting', true)).toEqual(['call', 'start', 'skip', 'remove']);
        expect(entryActions('called', false)).toEqual(['start', 'done', 'skip']);
        expect(entryActions('serving', true)).toEqual(['done', 'remove']);
        expect(entryActions('done', true)).toEqual([]);
    });

    test('shift line', () => {
        expect(shiftLabel({ working_today: true, shift: 'open' }).key).toBe('queue.shift.open');
        expect(shiftLabel({ working_today: true, shift: 'closed' }).key).toBe('queue.shift.closed');
        expect(shiftLabel({ working_today: true, shift: null }).key).toBe('queue.shift.notOpen');
        expect(shiftLabel({ working_today: false, shift: null }).key).toBe('queue.shift.notWorking');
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
        await runQueueAction({ kind: 'staff', staffId: 'st' }, ENTRY, 'call');
        expect(api).toHaveBeenLastCalledWith(`/api/staff/queue/${ENTRY}/call`, { method: 'POST', headers: { [STAFF_ID_HEADER]: 'st' } });
        await callNextInQueue({ kind: 'reception' }, 'st');
        expect(api).toHaveBeenLastCalledWith('/api/dashboard/queue/staff/st/call-next', { method: 'POST' });
        const result = await callNextInQueue({ kind: 'staff', staffId: 'st' }, 'st');
        expect(api).toHaveBeenLastCalledWith('/api/staff/queue/call-next', { method: 'POST', headers: { [STAFF_ID_HEADER]: 'st' } });
        expect(result).toMatchObject({ changed: true, moved: true, conflict: null, released: false });
    });

    test('the booking in the way and a released time come through', async () => {
        api.mockResolvedValueOnce({ ok: true, data: { entry: entry('called'), changed: true, moved: false, conflict: { start_at: '2026-12-04T09:00:00Z', client_name: 'Айгуль' } } });
        expect((await runQueueAction({ kind: 'reception' }, ENTRY, 'call')).conflict).toMatchObject({ client_name: 'Айгуль' });
        api.mockResolvedValueOnce({ ok: true, data: { entry: entry('done'), changed: true, moved: false, conflict: null, released: true } });
        expect((await runQueueAction({ kind: 'reception' }, ENTRY, 'done')).released).toBe(true);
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

    test('the waiting count of the shift close warning is 0 when the queue cannot be read', async () => {
        api.mockRejectedValueOnce(new Error('offline'));
        await expect(readStaffQueueWaiting('st')).resolves.toBe(0);
        api.mockResolvedValueOnce({ ok: true, data: { settings: { mode: 'staff' }, staff: [{ staff_id: 'st', entries: [entry('waiting'), entry('called'), entry('serving')] }] } });
        await expect(readStaffQueueWaiting('st')).resolves.toBe(2);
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
