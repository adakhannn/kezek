import { loadAnyMasterSlotsPage, loadMasterDaySlots, parseSlotsPage, type SlotsCursor } from './slots';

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
