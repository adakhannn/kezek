import { countsForMove, loadAnyMasterSlotsPage, loadMasterDaySlots, loadMoveSlots, parseSlotsPage, type SlotsCursor } from './slots';

const slot = { staff_id: 'm1', branch_id: 'b1', start_at: '2026-12-22T04:00:00Z', end_at: '2026-12-22T05:00:00Z' };
const cursor: SlotsCursor = { v: 1, scope: 's', staff_id: 'm1', start_at: null };
const client = (data: unknown, error: unknown = null) => ({ rpc: jest.fn(async () => ({ data, error })) });

describe('free slots loader (audit M10)', () => {
    test('one service of a master: the service function with its own duration', async () => {
        const db = client([slot]);
        await expect(loadMasterDaySlots(db, { bizId: 'biz', staffId: 'm1', day: '2026-12-22', serviceIds: ['s1'], durationMin: 90 })).resolves.toEqual([slot]);
        expect(db.rpc).toHaveBeenCalledWith('get_free_slots_service_day_v2', {
            p_biz_id: 'biz', p_service_id: 's1', p_staff_id: 'm1', p_day: '2026-12-22', p_per_staff: 400, p_step_min: 15,
        });
    });

    test('several services: the complex function with the total duration', async () => {
        const db = client(null);
        await expect(loadMasterDaySlots(db, { bizId: 'biz', staffId: 'm1', day: '2026-12-22', serviceIds: ['s1', 's2'], durationMin: 90 })).resolves.toEqual([]);
        expect(db.rpc).toHaveBeenCalledWith('get_free_slots_complex_day_v1', {
            p_biz_id: 'biz', p_branch_id: null, p_staff_id: 'm1', p_day: '2026-12-22', p_duration_min: 90, p_step_min: 15, p_per_staff: 400,
        });
    });

    test('«any master» and a missing duration never reach the day functions', async () => {
        const db = client([]);
        await expect(loadMasterDaySlots(db, { bizId: 'biz', staffId: 'any', day: 'd', serviceIds: ['s1'] })).rejects.toThrow('USE_PAGED_SLOTS');
        await expect(loadMasterDaySlots(db, { bizId: 'biz', staffId: 'm1', day: 'd', serviceIds: ['s1', 's2'] })).rejects.toThrow('SLOTS_DURATION_REQUIRED');
        expect(db.rpc).not.toHaveBeenCalled();
    });

    test('the database error is thrown as it came', async () => {
        const error = { message: 'not assigned', code: 'P0001' };
        await expect(loadMasterDaySlots(client(null, error), { bizId: 'biz', staffId: 'm1', day: 'd', serviceIds: ['s1'] })).rejects.toBe(error);
    });

    test('any master: every selected service is required, the cursor goes through', async () => {
        const db = client({ slots: [slot], next_cursor: null });
        await expect(loadAnyMasterSlotsPage(db, { bizId: 'biz', branchId: 'b1', day: 'd', serviceIds: ['s1', 's2'], durationMin: 60, cursor })).resolves.toEqual({ slots: [slot], nextCursor: null });
        expect(db.rpc).toHaveBeenCalledWith('get_free_slots_page_v1', expect.objectContaining({ p_service_id: null, p_duration_min: 60, p_service_ids: ['s1', 's2'], p_cursor: cursor }));
    });

    test('a cursor that does not move and a malformed page are errors, not «no free time»', async () => {
        const input = { bizId: 'biz', branchId: 'b1', day: 'd', serviceIds: ['s1'], cursor };
        await expect(loadAnyMasterSlotsPage(client({ slots: [], next_cursor: cursor }), input)).rejects.toThrow('SLOTS_CURSOR_DID_NOT_ADVANCE');
        for (const bad of [null, { slots: [] }, { slots: [{ ...slot, start_at: 'x' }], next_cursor: null }]) expect(() => parseSlotsPage(bad)).toThrow('INVALID_SLOTS_PAGE');
        expect(() => parseSlotsPage({ slots: [], next_cursor: { v: 2 } })).toThrow('INVALID_SLOTS_CURSOR');
    });
});

describe('moving a client\'s own booking (B-047)', () => {
    const booking = { id: 'b', staffId: 'm1', branchId: 'b1', durationMin: 60 };
    const now = new Date('2026-12-22T04:00:00Z');

    test('the starts come from the booking itself, from 30 minutes ahead, with the booked length', async () => {
        const db = client(['2026-12-22T04:15:00+00:00', '2026-12-22T04:30:00+00:00', '2026-12-22T05:15:00+00:00']);
        await expect(loadMoveSlots(db, booking, '2026-12-22', now)).resolves.toEqual([
            { staff_id: 'm1', branch_id: 'b1', start_at: '2026-12-22T04:30:00+00:00', end_at: '2026-12-22T05:30:00.000Z' },
            { staff_id: 'm1', branch_id: 'b1', start_at: '2026-12-22T05:15:00+00:00', end_at: '2026-12-22T06:15:00.000Z' },
        ]);
        expect(db.rpc).toHaveBeenCalledWith('client_booking_move_starts', { p_booking_id: 'b', p_day: '2026-12-22' });
    });

    test('a refusal and an answer of another shape are errors, never an empty day', async () => {
        const error = { message: 'BOOKING_NOT_FOUND', code: 'P0002' };
        await expect(loadMoveSlots(client(null, error), booking, '2026-12-22', now)).rejects.toBe(error);
        for (const bad of [null, {}, ['x'], [1]]) await expect(loadMoveSlots(client(bad), booking, '2026-12-22', now)).rejects.toThrow('INVALID_MOVE_STARTS');
    });

    test('«no free time» on the booking\'s own day is not known; a day off and the other days are', () => {
        const counts = new Map([['d1', { state: 'full' }], ['d2', { state: 'full' }], ['d3', { state: 'off' }], ['d4', { state: 'open' }]]);
        expect([...countsForMove(counts, 'd1')!.keys()]).toEqual(['d2', 'd3', 'd4']);
        expect(countsForMove(counts, 'd3')).toBe(counts);
        expect(countsForMove(counts, 'd4')).toBe(counts);
        expect(countsForMove(null, 'd1')).toBeNull();
    });
});
