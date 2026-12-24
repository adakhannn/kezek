jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { serverQueueRu } from '@/app/_components/i18n/dictionaries/serverQueue.ru';
import { logError } from '@/lib/log';
import {
    callNextInQueue,
    closeQueueAfterShift,
    commandQueueEntry,
    joinQueue,
    previewQueue,
    queueFailureResponse,
    readClientEntries,
    readStaffQueue,
} from '@/lib/walkInQueue/walkInQueueService';

const entry = { id: 'entry-1', status: 'waiting', booking_id: 'booking-1', position: 1 };
const db = (result: { data?: unknown; error?: { message: string; code?: string } | null }) =>
    ({ rpc: jest.fn().mockResolvedValue({ data: result.data ?? null, error: result.error ?? null }) });

beforeEach(() => jest.mocked(logError).mockClear());

describe('queueFailureResponse', () => {
    test.each([
        ['WALK_IN_DISABLED', 403, 'walk_in_disabled', serverQueueRu['server.queue.disabled']],
        ['WALK_IN_FULL', 409, 'walk_in_full', serverQueueRu['server.queue.full']],
        ['WALK_IN_WAIT_TOO_LONG', 409, 'walk_in_wait_too_long', serverQueueRu['server.queue.waitTooLong']],
        ['WALK_IN_ALREADY_QUEUED', 409, 'walk_in_already_queued', serverQueueRu['server.queue.alreadyQueued']],
        ['WALK_IN_BLOCKED', 403, 'walk_in_blocked', serverQueueRu['server.queue.blocked']],
        ['WALK_IN_DAILY_LIMIT', 429, 'walk_in_daily_limit', serverQueueRu['server.queue.dailyLimit']],
        ['WALK_IN_LOCATION_REQUIRED', 400, 'location_required', serverQueueRu['server.queue.locationRequired']],
        // The codes of a booking by time: the forms open the same phone field.
        ['WALK_IN_PHONE_REQUIRED', 400, 'client_phone_required', serverQueueRu['server.queue.phoneRequired']],
        ['WALK_IN_PHONE_INVALID', 400, 'invalid_client_phone', serverBookingRu['server.booking.guestPhoneInvalid']],
        ['WALK_IN_NOT_FOUND', 404, 'not_found', serverQueueRu['server.queue.notFound']],
        ['WALK_IN_FORBIDDEN', 403, 'forbidden', serverQueueRu['server.queue.forbidden']],
        ['WALK_IN_INVALID_TRANSITION', 409, 'walk_in_invalid_transition', serverQueueRu['server.queue.invalidTransition']],
        ['INVALID_WALK_IN_REQUEST', 400, 'validation', serverQueueRu['server.queue.invalidRequest']],
    ])('%s answers %i %s', async (code, status, error, message) => {
        const response = queueFailureResponse({ message: code, code: 'P0001' }, 'Test');
        expect(response.status).toBe(status);
        expect(await response.json()).toEqual(expect.objectContaining({ ok: false, error, message }));
        expect(logError).not.toHaveBeenCalled();
    });

    test('«too far» carries the rounded distance and the radius, never the position', async () => {
        const response = queueFailureResponse({ message: 'WALK_IN_TOO_FAR:850:500', code: 'P0001' }, 'Test');
        expect(response.status).toBe(403);
        const body = await response.json();
        expect(body.error).toBe('walk_in_too_far');
        expect(body.message).toContain('850');
        expect(body.message).toContain('500');
        expect(body.details).toEqual({ distance_m: 850, radius_m: 500 });
    });

    test('a lock timeout is a retryable 503', async () => {
        expect(queueFailureResponse({ message: 'canceling statement due to lock timeout', code: '55P03' }, 'Test').status).toBe(503);
    });

    test('an unknown database error is logged without its text and answered generically', async () => {
        const response = queueFailureResponse({ message: 'relation "secret" does not exist', code: '42P01' }, 'Test');
        expect(response.status).toBe(500);
        const body = await response.json();
        expect(JSON.stringify(body)).not.toContain('secret');
        expect(logError).toHaveBeenCalledWith('Test', 'Walk-in queue command failed', { sqlState: '42P01' });
    });
});

test('preview passes the verified actor and origin to walk_in_preview', async () => {
    const port = db({ data: { available: true, staff_id: 's', eta_start: 'x', position: 1, waiting_count: 0, options: [] } });
    const result = await previewQueue(port, { bizId: 'b', branchId: 'br', staffId: null, serviceIds: ['s1'], actorId: 'u', origin: 'client_app' }, 'T');
    expect(result.ok).toBe(true);
    expect(port.rpc).toHaveBeenCalledWith('walk_in_preview', {
        p_biz: 'b', p_branch: 'br', p_staff: null, p_service_ids: ['s1'], p_actor: 'u', p_origin: 'client_app',
    });
});

test('join answers the ticket and whether it was a replay', async () => {
    const port = db({ data: { entry, replayed: true } });
    const result = await joinQueue(port, {
        requestId: 'r', actorId: 'u', origin: 'reception',
        payload: { biz_id: 'b', branch_id: 'br', staff_id: null, service_ids: ['s1'] },
    }, 'T');
    expect(result).toEqual({ ok: true, data: { entry, replayed: true } });
    expect(port.rpc).toHaveBeenCalledWith('walk_in_join', {
        p_request_id: 'r', p_payload: { biz_id: 'b', branch_id: 'br', staff_id: null, service_ids: ['s1'] }, p_actor: 'u', p_origin: 'reception',
    });
});

test('an unexpected result shape is a logged 500, not a partial answer', async () => {
    const result = await joinQueue(db({ data: { entry: { id: 1 } } }), {
        requestId: 'r', actorId: 'u', origin: 'reception', payload: { biz_id: 'b', branch_id: 'br', staff_id: null, service_ids: ['s1'] },
    }, 'T');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(500);
    expect(logError).toHaveBeenCalledWith('T', 'Walk-in queue command returned an unexpected result', { rpc: 'walk_in_join' });
});

test('a command returns the «Мастер готов» event id to send now', async () => {
    const port = db({ data: { entry, changed: true, moved: true, conflict: null, notify_event_id: 'event-1' } });
    const result = await commandQueueEntry(port, { entryId: 'entry-1', action: 'call', actorId: 'u', as: 'staff' }, 'T');
    expect(result).toEqual({ ok: true, data: { entry, changed: true, moved: true, conflict: null, notifyEventId: 'event-1', overHours: false, finished: [], released: false } });
    expect(port.rpc).toHaveBeenCalledWith('walk_in_command_recorded', { p_entry_id: 'entry-1', p_action: 'call', p_actor: 'u', p_as: 'staff' });
});

test('«Готово, следующий» names the person of the button and tells whom it finished', async () => {
    const conflict = { booking_id: 'x', kind: 'upcoming' };
    const port = db({ data: { entry, changed: true, moved: true, conflict, notify_event_id: null, over_hours: true, finished: ['previous', 7] } });
    const result = await callNextInQueue(port, { staffId: 's', actorId: 'u', as: 'staff', finishId: 'entry-0', expectedId: 'entry-1' }, 'T');
    expect(result).toMatchObject({ ok: true, data: { conflict, overHours: true, finished: ['previous'] } });
    expect(port.rpc).toHaveBeenCalledWith('walk_in_call_next', { p_staff_id: 's', p_actor: 'u', p_as: 'staff', p_finish: 'entry-0', p_expected: 'entry-1' });
    await callNextInQueue(port, { staffId: 's', actorId: 'u', as: 'reception' }, 'T');
    expect(port.rpc).toHaveBeenLastCalledWith('walk_in_call_next', { p_staff_id: 's', p_actor: 'u', p_as: 'reception' });
});

test('call-next maps an empty queue to 409', async () => {
    const result = await callNextInQueue(db({ error: { message: 'WALK_IN_QUEUE_EMPTY', code: 'P0001' } }), { staffId: 's', actorId: 'u', as: 'reception' }, 'T');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(409);
});

test('a thrown transport error is a 503 the client may retry', async () => {
    const port = { rpc: jest.fn().mockRejectedValue(new Error('fetch failed')) };
    const result = await readClientEntries(port, 'u', 'T');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(503);
});

test('the staff queue and the client entries are validated', async () => {
    expect((await readStaffQueue(db({ data: { staff: [] } }), { bizId: 'b', branchId: 'br', staffId: null, actorId: 'u', as: 'reception' }, 'T')).ok).toBe(true);
    expect((await readStaffQueue(db({ data: [] }), { bizId: 'b', branchId: 'br', staffId: null, actorId: 'u', as: 'reception' }, 'T')).ok).toBe(false);
    expect(await readClientEntries(db({ data: [entry] }), 'u', 'T')).toEqual({ ok: true, data: [entry] });
});

test('closing a shift ends that day\'s queue and never fails the close', async () => {
    const db = { rpc: jest.fn().mockResolvedValue({ data: 2, error: null }) };
    expect(await closeQueueAfterShift(db, { staffId: 'staff-1', actorId: 'user-1', as: 'staff' }, 'Test')).toBe(2);
    expect(db.rpc).toHaveBeenCalledWith('walk_in_close_staff_day', { p_staff_id: 'staff-1', p_actor: 'user-1', p_as: 'staff', p_reason: 'shift_closed' });
    db.rpc.mockResolvedValue({ data: null, error: { message: 'WALK_IN_FORBIDDEN', code: '42501' } });
    expect(await closeQueueAfterShift(db, { staffId: 'staff-1', actorId: 'user-1', as: 'reception' }, 'Test')).toBeNull();
    db.rpc.mockRejectedValue(new Error('network'));
    expect(await closeQueueAfterShift(db, { staffId: 'staff-1', actorId: 'user-1', as: 'reception' }, 'Test')).toBeNull();
});
