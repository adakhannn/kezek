import { logWarn } from '@/lib/log';
import { loadBranchDays, readBranchWeekHours } from '@/lib/publicBranchHours';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('next/cache', () => jest.requireActual('@/__tests__/helpers/nextCache').cacheLikeNext());
jest.mock('@/lib/log', () => ({ logWarn: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn(() => { throw new Error('no service env'); }) }));

function fakeClient(result: { data: unknown; error: unknown }) {
    const calls: Array<[string, unknown[]]> = [];
    const builder = {
        select: (...args: unknown[]) => { calls.push(['select', args]); return builder; },
        eq: (...args: unknown[]) => { calls.push(['eq', args]); return builder; },
        in: (...args: unknown[]) => { calls.push(['in', args]); return Promise.resolve(result); },
    };
    const client = { from: jest.fn((table: string) => { calls.push(['from', [table]]); return builder; }) };
    return { client: client as never, calls };
}

describe('readBranchWeekHours', () => {
    test('reads the hours of this business and these branches only, by weekday', async () => {
        const { client, calls } = fakeClient({
            data: [
                { branch_id: 'b1', day_of_week: 1, intervals: [{ start: '14:00', end: '20:00' }, { start: '09:00', end: '13:00' }] },
                { branch_id: 'b1', day_of_week: 0, intervals: [] },
                { branch_id: 'other', day_of_week: 1, intervals: [{ start: '09:00', end: '18:00' }] },
                { branch_id: 'b1', day_of_week: 9, intervals: [{ start: '09:00', end: '18:00' }] },
                { branch_id: 'b1', day_of_week: 2, intervals: 'garbage' },
            ],
            error: null,
        });
        const hours = await readBranchWeekHours('biz-1', ['b1'], client);
        expect(calls).toContainEqual(['from', ['branch_working_hours']]);
        expect(calls).toContainEqual(['eq', ['biz_id', 'biz-1']]);
        expect(calls).toContainEqual(['in', ['branch_id', ['b1']]]);
        expect(hours).toEqual({ b1: { 0: [], 1: [{ start: '09:00', end: '13:00' }, { start: '14:00', end: '20:00' }], 2: [] } });
    });

    test('a failed read (or no service client) answers nothing instead of failing the page', async () => {
        expect(await readBranchWeekHours('biz-1', ['b1'], fakeClient({ data: null, error: { message: 'x' } }).client)).toEqual({});
        expect(await readBranchWeekHours('biz-1', ['b1'])).toEqual({});
        expect(await readBranchWeekHours('biz-1', [])).toEqual({});
    });
});

describe('loadBranchDays', () => {
    const rpc = jest.fn();
    const { client } = fakeClient({ data: [{ branch_id: 'b1', day_of_week: 1, intervals: [{ start: '09:00', end: '18:00' }] }], error: null });
    beforeEach(() => {
        (getServiceClient as jest.Mock).mockReturnValue(Object.assign(client, { rpc }));
        jest.useFakeTimers({ now: new Date('2026-12-24T20:00:00Z'), doNotFake: ['setTimeout', 'clearTimeout', 'nextTick', 'queueMicrotask'] });
    });
    afterEach(() => jest.useRealTimers());

    test('the hours and the closed dates from the own today of the salon on, kept for a minute; closed dates that failed are asked for again', async () => {
        const salon = { id: 'biz-1', tz: 'Asia/Bishkek' };
        const hours = { b1: { 1: [{ start: '09:00', end: '18:00' }] } };
        rpc.mockResolvedValueOnce({ data: null, error: { code: '57014' } });
        expect(await loadBranchDays(salon, ['b1'])).toEqual({ hours, closures: {} });
        expect(logWarn).toHaveBeenCalledWith('BranchClosures', 'Closures of the branches could not be read', { code: '57014' });

        rpc.mockResolvedValue({ data: [{ branch_id: 'b1', date_from: '2026-12-31', date_to: '2027-01-02', note: 'С праздником' }], error: null });
        const closures = { b1: [{ from: '2026-12-31', to: '2027-01-02', note: 'С праздником' }] };
        expect(await loadBranchDays(salon, ['b1'])).toEqual({ hours, closures });
        // 20:00 UTC on the 24th is already the 25th in Bishkek.
        expect(rpc).toHaveBeenLastCalledWith('branch_closures_ahead', { p_branches: ['b1'], p_from: '2026-12-25' });
        expect(await loadBranchDays(salon, ['b1'])).toEqual({ hours, closures });
        expect(rpc).toHaveBeenCalledTimes(2);
    });

    test('a database without closures has none', async () => {
        rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
        expect((await loadBranchDays({ id: 'biz-2' }, ['b2'])).closures).toEqual({});
    });
});
