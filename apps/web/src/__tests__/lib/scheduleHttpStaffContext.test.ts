import { scheduleHttp } from '@/lib/scheduling/server';
import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { explicitSchedulingEnabled } from '@/lib/scheduling/config';
import { dayOffPicksEnabled } from '@/lib/dayOff/dayOffConfig';
import { getServiceClient } from '@/lib/supabaseService';

import { createTableMock } from '../api/testHelpers';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/dayOff/dayOffConfig', () => ({ dayOffPicksEnabled: jest.fn() }));
jest.mock('@/lib/scheduling/config', () => ({ explicitSchedulingEnabled: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn(), getStaffContextForRequest: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));

const STAFF = '00000000-0000-4000-8000-0000000000aa';

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(explicitSchedulingEnabled).mockReturnValue(true);
    const builder = { select: jest.fn(() => builder), eq: jest.fn(() => builder), single: jest.fn().mockResolvedValue({ data: { tz: 'Asia/Bishkek' }, error: null }) };
    jest.mocked(getServiceClient).mockReturnValue({
        from: jest.fn(() => builder),
        rpc: jest.fn().mockResolvedValue({ data: { revision: 1, timezone: 'Asia/Bishkek', today: '2026-11-26', days: [] }, error: null }),
    } as never);
});

describe('GET /api/staff/me/schedule (S3)', () => {
    test('the employee is resolved from the request, so the app\'s Bearer token and X-Kezek-Staff-Id work', async () => {
        jest.mocked(getStaffContextForRequest).mockResolvedValue({ staffId: STAFF, bizId: 'biz-1' } as never);
        const request = new Request('http://localhost/api/staff/me/schedule?from=2026-11-23&to=2026-12-06', {
            headers: { Authorization: 'Bearer app-token', 'X-Kezek-Staff-Id': STAFF },
        });
        const response = await scheduleHttp(request);
        expect(response.status).toBe(200);
        expect(getStaffContextForRequest).toHaveBeenCalledWith(request, 'ExplicitSchedule');
        expect(getBizContextForManagers).not.toHaveBeenCalled();
        expect(jest.mocked(getServiceClient).mock.results[0].value.rpc).toHaveBeenCalledWith('read_staff_schedule', {
            p_staff: STAFF, p_biz: 'biz-1', p_from: '2026-11-23', p_to: '2026-12-06',
        });
    });

    test('while the explicit model is off the endpoint answers 503 before any auth (the app falls back)', async () => {
        jest.mocked(explicitSchedulingEnabled).mockReturnValue(false);
        const response = await scheduleHttp(new Request('http://localhost/api/staff/me/schedule'));
        expect(response.status).toBe(503);
        expect(getStaffContextForRequest).not.toHaveBeenCalled();
    });
});

describe('what the schedule says about closed days and planned weeks (B-011)', () => {
    const closed = (date: string) => ({ date, branch_id: 'b', tz: 'Asia/Bishkek', source: 'absence', intervals: [], breaks: [] });
    const work = { date: '2026-12-16', branch_id: 'b', tz: 'Asia/Bishkek', source: 'week', intervals: [{ start: '10:00', end: '19:00' }], breaks: [] };

    function client(tables: Record<string, unknown>, rpcData: unknown) {
        const mock = createTableMock({ businesses: { data: [{ tz: 'Asia/Bishkek' }] }, ...tables } as never);
        jest.mocked(getServiceClient).mockReturnValue({ from: (mock as unknown as { from: unknown }).from, rpc: jest.fn().mockResolvedValue({ data: rpcData, error: null }) } as never);
        return mock;
    }
    const readDays = async () => {
        jest.mocked(getStaffContextForRequest).mockResolvedValue({ staffId: STAFF, bizId: 'biz-1' } as never);
        const response = await scheduleHttp(new Request('http://localhost/api/staff/me/schedule?from=2026-12-16&to=2026-12-18'));
        return (await response.json()).data.days as Record<string, unknown>[];
    };
    const snapshot = { revision: 1, timezone: 'Asia/Bishkek', today: '2026-12-16', days: [work, closed('2026-12-17'), closed('2026-12-18')] };

    test('a day off and an absence differ by time_off_kind; the source stays as old apps know it', async () => {
        jest.mocked(dayOffPicksEnabled).mockReturnValue(true);
        client({ staff_time_off: { data: [
            { date_from: '2026-12-17', date_to: '2026-12-17', kind: 'day_off' },
            { date_from: '2026-12-18', date_to: '2026-12-25', kind: 'absence' },
        ] } }, snapshot);
        const days = await readDays();
        expect(days.map(day => [day.source, day.time_off_kind])).toEqual([['week', undefined], ['absence', 'day_off'], ['absence', 'absence']]);
    });

    test('an unread kind leaves the schedule as it is', async () => {
        jest.mocked(dayOffPicksEnabled).mockReturnValue(true);
        client({ staff_time_off: { error: { message: 'timeout' } } }, snapshot);
        expect(await readDays()).toEqual(snapshot.days);
    });

    test('a week draft carries the planned weeks that take over: the last save wins (20261231340000)', async () => {
        jest.mocked(getBizContextForManagers).mockResolvedValue({ userId: 'u', bizId: 'biz-1' } as never);
        const mock = client({ staff_schedule_versions: { data: [
            { effective_from: '2027-02-01', branch_id: 'b', days: { 1: 'new' }, revision: 5 },
            { effective_from: '2027-02-01', branch_id: 'b', days: { 1: 'old' }, revision: 4 },
            { effective_from: '2027-03-01', branch_id: 'c', days: { 1: 'march' }, revision: 6 },
            // Saved before the February week, which starts earlier: never in force.
            { effective_from: '2027-04-01', branch_id: 'c', days: { 1: 'april' }, revision: 3 },
            // The week in force today.
            { effective_from: '2026-11-01', branch_id: 'b', days: { 1: 'now' }, revision: 2 },
        ] } }, { revision: 5, days: {}, branchId: 'b', source: 'week' });
        const response = await scheduleHttp(new Request('http://localhost/x?draftKind=week&draftDate=2026-12-16'), STAFF);
        expect((await response.json()).data).toEqual({
            revision: 5, days: {}, branchId: 'b', source: 'week',
            planned: [{ from: '2027-02-01', branchId: 'b', days: { 1: 'new' } }, { from: '2027-03-01', branchId: 'c', days: { 1: 'march' } }],
        });
        const calls = (mock as unknown as { queries: { table: string; calls: unknown[][] }[] }).queries.find(query => query.table === 'staff_schedule_versions')!.calls;
        expect(calls).toEqual(expect.arrayContaining([['eq', 'staff_id', STAFF], ['eq', 'biz_id', 'biz-1'], ['eq', 'kind', 'week']]));
    });
});
