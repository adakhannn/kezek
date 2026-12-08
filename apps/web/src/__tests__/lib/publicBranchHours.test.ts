import { readBranchWeekHours } from '@/lib/publicBranchHours';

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
