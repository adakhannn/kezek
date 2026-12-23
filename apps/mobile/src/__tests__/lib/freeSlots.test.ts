import * as fs from 'fs';
import * as path from 'path';

import { loadRescheduleSlots } from '../../lib/bookingReschedule';
import { supabase } from '../../lib/supabase';
import { fetchFreeSlots as fetchDashboardSlots } from '../../screens/manage/bookings/bookingsData';
import { fetchFreeSlots as fetchStaffSlots, type StaffBookingService } from '../../screens/staff/staffCreateBooking';

const rpc = supabase.rpc as jest.Mock;
const DAY = '2035-01-01';
const slot = (staffId: string, branchId: string, hour: string) => ({
    staff_id: staffId, branch_id: branchId, start_at: `${DAY}T${hour}:00:00Z`, end_at: `${DAY}T${hour}:45:00Z`,
});
const service = (id: string, duration: number): StaffBookingService => ({ id, name_ru: id, duration_min: duration, branch_id: 'b1' });

beforeEach(() => rpc.mockReset());

describe('free times come from one loader (audit M10)', () => {
    test('no screen or helper of the app calls the slot functions itself', () => {
        const src = path.join(__dirname, '../../');
        const callers = (fs.readdirSync(src, { recursive: true }) as string[])
            .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
            .filter((file) => /rpc\(\s*['"]get_free_slots/.test(fs.readFileSync(path.join(src, file), 'utf8')));
        expect(callers).toEqual([]);
    });

    test('the master books: one service by its own duration, several by the total in the chosen branch', async () => {
        rpc.mockResolvedValue({ data: [slot('m1', 'b1', '10')], error: null });
        const params = { bizId: 'biz', branchId: 'b1', staffId: 'm1', day: DAY };

        await expect(fetchStaffSlots({ ...params, services: [service('s1', 30)] })).resolves.toEqual([slot('m1', 'b1', '10')]);
        expect(rpc).toHaveBeenLastCalledWith('get_free_slots_service_day_v2', expect.objectContaining({ p_service_id: 's1', p_staff_id: 'm1', p_day: DAY }));

        await fetchStaffSlots({ ...params, services: [service('s1', 30), service('s2', 60)] });
        expect(rpc).toHaveBeenLastCalledWith('get_free_slots_complex_day_v1', expect.objectContaining({ p_branch_id: 'b1', p_duration_min: 90, p_staff_id: 'm1' }));

        rpc.mockClear();
        await expect(fetchStaffSlots({ ...params, services: [] })).resolves.toEqual([]);
        await expect(fetchStaffSlots({ ...params, services: [service('s1', 0), service('s2', 0)] })).resolves.toEqual([]);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('moving a visit asks for the booking itself and keeps the master, the branch and the booked duration', async () => {
        rpc.mockResolvedValue({ data: [`${DAY}T09:00:00Z`, `${DAY}T10:15:00Z`], error: null });
        const target = { bookingId: 'v1', bizId: 'biz', branchId: 'b1', staffId: 'm1', startAt: `${DAY}T10:00:00Z`, endAt: `${DAY}T10:45:00Z` };

        const free = await loadRescheduleSlots(target, DAY, new Date(`${DAY}T00:00:00Z`));

        expect(rpc).toHaveBeenCalledWith('client_booking_move_starts', { p_booking_id: 'v1', p_day: DAY });
        expect(free).toEqual([
            { staff_id: 'm1', branch_id: 'b1', start_at: `${DAY}T09:00:00Z`, end_at: `${DAY}T09:45:00.000Z` },
            { staff_id: 'm1', branch_id: 'b1', start_at: `${DAY}T10:15:00Z`, end_at: `${DAY}T11:00:00.000Z` },
        ]);
    });

    test('a refused read is an error, never an empty day', async () => {
        const refusal = { message: 'not assigned', code: 'P0001' };
        rpc.mockResolvedValue({ data: null, error: refusal });
        await expect(fetchDashboardSlots({ bizId: 'biz', serviceId: 's1', staffId: 'm1', day: DAY })).rejects.toBe(refusal);
    });
});
