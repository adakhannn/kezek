import { getBizContextForManagers } from '@/lib/authBiz';
import { BizAccessError } from '@/lib/authDiagnostics';
import { dayOffPicksEnabled } from '@/lib/dayOff/dayOffConfig';
import { explicitSchedulingEnabled } from '@/lib/scheduling/config';
import { teamWeekHttp } from '@/lib/scheduling/teamWeek';
import { getServiceClient } from '@/lib/supabaseService';

import { createTableMock } from '../api/testHelpers';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/dayOff/dayOffConfig', () => ({ dayOffPicksEnabled: jest.fn() }));
jest.mock('@/lib/scheduling/config', () => ({ explicitSchedulingEnabled: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn(), getStaffContextForRequest: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));

const BIZ = 'biz-1';
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const week = (hours: boolean) => Object.fromEntries(['1', '2', '3', '4', '5', '6', '7'].map((key) => [key, { intervals: hours && key === '1' ? [{ start: '10:00', end: '19:00' }] : [], breaks: [] }]));
const day = (date: string, extra: Record<string, unknown> = {}) => ({ date, branch_id: 'br', tz: 'Asia/Bishkek', source: 'week', intervals: [], breaks: [], ...extra });

function setup({ staff = [{ id: A, full_name: 'Айгуль', branch_id: 'br' }, { id: B, full_name: 'Бермет', branch_id: 'br' }], versions = [] as unknown[], timeOff = [] as unknown[] } = {}) {
    const mock = createTableMock({
        businesses: { data: { tz: 'Asia/Bishkek' } },
        staff: { data: staff },
        branches: { data: [{ id: 'br', name: 'Центр' }] },
        staff_schedule_versions: { data: versions },
        staff_time_off: { data: timeOff },
    } as never);
    mock.rpc.mockImplementation((_name: string, args: { p_staff: string; p_from: string }) => Promise.resolve({
        data: {
            revision: args.p_staff === A ? 4 : 0, timezone: 'Asia/Bishkek', today: '2026-12-18',
            days: Array.from({ length: 7 }, (_, index) => day(`2026-12-${14 + index}`, args.p_staff === A && index === 6 ? { source: 'absence' } : args.p_staff === B ? { source: 'unconfigured' } : {})),
        },
        error: null,
    }));
    jest.mocked(getServiceClient).mockReturnValue(mock as never);
    return mock;
}

const get = async (query = '') => teamWeekHttp(new Request(`http://localhost/api/dashboard/schedule/week${query}`));

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(new Date('2026-12-18T06:00:00Z'));
    jest.mocked(explicitSchedulingEnabled).mockReturnValue(true);
    jest.mocked(dayOffPicksEnabled).mockReturnValue(true);
    jest.mocked(getBizContextForManagers).mockResolvedValue({ bizId: BIZ, userId: 'owner' } as never);
});
afterEach(() => jest.useRealTimers());

describe('GET /api/dashboard/schedule/week', () => {
    test('the week from Monday: every active master of the business, resolved day by day', async () => {
        const mock = setup({
            versions: [{ staff_id: A, effective_from: '2026-12-01', revision: 3, days: week(true) }, { staff_id: B, effective_from: '2026-12-01', revision: 1, days: week(false) }],
            timeOff: [{ staff_id: A, date_from: '2026-12-20', date_to: '2026-12-20', kind: 'day_off' }],
        });
        const response = await get('?from=2026-12-18');
        expect(response.status).toBe(200);
        const { data } = await response.json();
        expect(data).toMatchObject({ today: '2026-12-18', from: '2026-12-14', to: '2026-12-20', daysOffSettings: true, branches: [{ id: 'br', name: 'Центр' }] });
        expect(data.dates).toHaveLength(7);
        expect(data.staff.map((m: { id: string; revision: number; scheduleSet: boolean }) => [m.id, m.revision, m.scheduleSet])).toEqual([[A, 4, true], [B, 0, false]]);
        expect(data.staff[0].days[6]).toMatchObject({ source: 'absence', time_off_kind: 'day_off' });
        expect(mock.rpc).toHaveBeenCalledWith('read_staff_schedule', { p_staff: A, p_biz: BIZ, p_from: '2026-12-14', p_to: '2026-12-20' });
        // Every read is of this business.
        for (const query of mock.queries) {
            expect(query.calls).toEqual(expect.arrayContaining([expect.arrayContaining(query.table === 'businesses' ? ['eq', 'id', BIZ] : ['eq', 'biz_id', BIZ])]));
        }
        expect(mock.queries.find((query) => query.table === 'staff')?.calls).toEqual(expect.arrayContaining([['eq', 'is_active', true]]));
    });

    test('without from it is this week of the business; a planned week with hours counts as set', async () => {
        setup({ versions: [{ staff_id: B, effective_from: '2027-01-05', revision: 2, days: week(true) }] });
        const { data } = await (await get()).json();
        expect(data.from).toBe('2026-12-14');
        expect(data.staff.map((m: { scheduleSet: boolean }) => m.scheduleSet)).toEqual([false, true]);
    });

    test('a wrong date is refused before any schedule is read', async () => {
        const mock = setup();
        const response = await get('?from=2026-13-01');
        expect(response.status).toBe(400);
        expect(mock.rpc).not.toHaveBeenCalled();
    });

    test('while the model is off it answers 503 before auth', async () => {
        jest.mocked(explicitSchedulingEnabled).mockReturnValue(false);
        expect((await get()).status).toBe(503);
        expect(getBizContextForManagers).not.toHaveBeenCalled();
    });

    test('a person without the business cabinet (an administrator, a master) is refused', async () => {
        jest.mocked(getBizContextForManagers).mockRejectedValue(new BizAccessError('NO_BIZ_ACCESS', 'no'));
        setup();
        expect((await get()).status).toBe(403);
    });

    test('a failed read is a 500 without the database text', async () => {
        const mock = setup();
        mock.rpc.mockResolvedValue({ data: null, error: { message: 'relation secret does not exist' } });
        const response = await get();
        expect(response.status).toBe(500);
        expect(JSON.stringify(await response.json())).not.toContain('secret');
    });

    test('without the day-off picks the kinds are not read and the link is not offered', async () => {
        jest.mocked(dayOffPicksEnabled).mockReturnValue(false);
        const mock = setup();
        const { data } = await (await get()).json();
        expect(data.daysOffSettings).toBe(false);
        expect(mock.queries.some((query) => query.table === 'staff_time_off')).toBe(false);
        expect(data.staff[0].days[6].time_off_kind).toBeUndefined();
    });
});
