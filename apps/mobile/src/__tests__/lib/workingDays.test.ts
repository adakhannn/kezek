import { apiRequest } from '../../lib/api';
import { rescheduleInitialDay } from '../../lib/bookingReschedule';
import { fetchPublicWorkLocations, workingDaysOf } from '../../lib/workingDays';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

describe('working days (QA 2 Dec: days off offered, then «нет слотов»)', () => {
    test('the public read keeps the server\'s completeness', async () => {
        api.mockResolvedValueOnce({
            ok: true,
            availabilityComplete: true,
            data: [{ staff_id: 's-1', branch_id: 'br-1', date_on: '2026-12-03' }, { bad: true }],
        });
        await expect(fetchPublicWorkLocations('biz-1', '2026-12-02', '2026-12-31')).resolves.toEqual({
            rows: [{ staff_id: 's-1', branch_id: 'br-1', date_on: '2026-12-03' }],
            complete: true,
        });
        expect(api).toHaveBeenCalledWith('/api/public/work-locations?bizId=biz-1&from=2026-12-02&to=2026-12-31', { method: 'GET' });

        api.mockResolvedValueOnce({ ok: true, data: [] });
        await expect(fetchPublicWorkLocations('biz-1', '2026-12-02', '2026-12-31')).resolves.toEqual({ rows: [], complete: false });
    });

    test('days off are known only from a complete answer', () => {
        const rows = [
            { staff_id: 's-1', branch_id: 'br-1', date_on: '2026-12-03' },
            { staff_id: 's-2', branch_id: 'br-1', date_on: '2026-12-04' },
            { staff_id: 's-1', branch_id: 'br-2', date_on: '2026-12-05' },
        ];
        expect(workingDaysOf({ rows, complete: false }, { branchId: 'br-1', staffIds: ['s-1'] })).toBeNull();
        expect(workingDaysOf(undefined, { branchId: 'br-1', staffIds: null })).toBeNull();
        expect([...workingDaysOf({ rows, complete: true }, { branchId: 'br-1', staffIds: ['s-1'] }) ?? []]).toEqual(['2026-12-03']);
        // "Любой мастер": any master of the branch.
        expect([...workingDaysOf({ rows, complete: true }, { branchId: 'br-1', staffIds: null }) ?? []]).toEqual(['2026-12-03', '2026-12-04']);
    });

    test('the reschedule picker opens on the booking\'s day or the next working day, not today', () => {
        const days = ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
        expect(rescheduleInitialDay(days, '2026-12-04', null)).toBe('2026-12-04');
        expect(rescheduleInitialDay(days, '2026-12-04', new Set(['2026-12-02', '2026-12-04']))).toBe('2026-12-04');
        // The booking's day is now a day off: the next working day after it.
        expect(rescheduleInitialDay(days, '2026-12-04', new Set(['2026-12-02', '2026-12-06']))).toBe('2026-12-06');
        // A booking in the past or beyond the window: the first working day.
        expect(rescheduleInitialDay(days, '2026-11-20', new Set(['2026-12-03']))).toBe('2026-12-03');
        expect(rescheduleInitialDay(days, '2027-01-20', new Set(['2026-12-05']))).toBe('2026-12-05');
        expect(rescheduleInitialDay(days, '2027-01-20', null)).toBe('2026-12-02');
    });
});
