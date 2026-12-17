jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));

import { logError } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';
import { readQueueAvailability } from '@/lib/walkInQueue/walkInQueueAvailability';
import { runQueueAvailabilityHttp } from '@/lib/walkInQueue/walkInQueueHttp';

const BIZ = '11111111-1111-4111-8111-111111111111';
const B1 = '22222222-2222-4222-8222-222222222222';
const B2 = '33333333-3333-4333-8333-333333333333';

type Answer = { data: unknown; error: unknown };
function admin(tables: Record<string, Answer>) {
    const calls: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
    const from = jest.fn((table: string) => {
        const call = { table, filters: [] as Array<[string, unknown]> };
        calls.push(call);
        const answer = tables[table];
        const query: Record<string, unknown> = {
            select: () => query,
            eq: (column: string, value: unknown) => { call.filters.push([column, value]); return query; },
            maybeSingle: async () => answer,
            then: (resolve: (value: Answer) => unknown) => Promise.resolve(answer).then(resolve),
        };
        return query;
    });
    return { client: { from } as unknown as ReturnType<typeof getServiceClient>, calls };
}

const business = (over: Record<string, unknown> = {}) => ({
    data: { id: BIZ, tz: 'Asia/Bishkek', is_approved: true, walk_in_queue_mode: 'clients', walk_in_requires_shift: true, walk_in_join_radius_m: 500, ...over },
    error: null,
});

afterEach(() => jest.useRealTimers());

test('a salon with the client queue: open masters per branch on the salon day, location only with coordinates', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-04T20:30:00Z')); // 02:30 on 5 December in Bishkek
    const { client, calls } = admin({
        businesses: business(),
        branches: { data: [{ id: B1, lat: 40.5, lon: 72.8 }, { id: B2, lat: null, lon: null }], error: null },
        staff_shifts: { data: [{ branch_id: B1, staff_id: 's1' }, { branch_id: B1, staff_id: 's1' }, { branch_id: B1, staff_id: 's2' }], error: null },
    });
    await expect(readQueueAvailability(client, BIZ, 'T')).resolves.toEqual({
        enabled: true,
        requires_shift: true,
        branches: [
            { branch_id: B1, open_staff: 2, needs_location: true },
            { branch_id: B2, open_staff: 0, needs_location: false },
        ],
    });
    expect(calls.find((call) => call.table === 'staff_shifts')?.filters).toEqual([['biz_id', BIZ], ['shift_date', '2026-12-05'], ['status', 'open']]);
    expect(calls.find((call) => call.table === 'branches')?.filters).toEqual([['biz_id', BIZ], ['is_active', true]]);
});

test('a branch closed today takes no queue, even with a shift opened before it was closed', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-04T20:30:00Z')); // 5 December in Bishkek
    const { client } = admin({
        businesses: business(),
        branches: { data: [{ id: B1, lat: 1, lon: 2 }, { id: B2, lat: null, lon: null }], error: null },
        staff_shifts: { data: [{ branch_id: B1, staff_id: 's1' }], error: null },
    });
    const rpc = jest.fn(async () => ({ data: [{ branch_id: B1, date_from: '2026-12-05', date_to: '2026-12-05', note: null }, { branch_id: B2, date_from: '2026-12-06', date_to: '2026-12-06', note: null }], error: null }));
    const answer = await readQueueAvailability({ ...client, rpc } as never, BIZ, 'T');
    expect(answer).toMatchObject({ branches: [{ branch_id: B2 }] });
    expect(rpc).toHaveBeenCalledWith('branch_closures_ahead', { p_branches: [B1, B2], p_from: '2026-12-05' });
});

test('queue off or reception-only: nothing else is read and nothing is told', async () => {
    for (const mode of ['off', 'staff']) {
        const { client, calls } = admin({ businesses: business({ walk_in_queue_mode: mode }) });
        await expect(readQueueAvailability(client, BIZ, 'T')).resolves.toEqual({ enabled: false, requires_shift: false, branches: [] });
        expect(calls.map((call) => call.table)).toEqual(['businesses']);
    }
});

test('no radius means no location request; an unapproved business is not found; a failed read is an error', async () => {
    const noRadius = admin({ businesses: business({ walk_in_join_radius_m: null, walk_in_requires_shift: false }), branches: { data: [{ id: B1, lat: 1, lon: 2 }], error: null }, staff_shifts: { data: [], error: null } });
    await expect(readQueueAvailability(noRadius.client, BIZ, 'T')).resolves.toEqual({ enabled: true, requires_shift: false, branches: [{ branch_id: B1, open_staff: 0, needs_location: false }] });
    await expect(readQueueAvailability(admin({ businesses: business({ is_approved: false }) }).client, BIZ, 'T')).resolves.toBeNull();
    await expect(readQueueAvailability(admin({ businesses: { data: null, error: { message: 'db down' } } }).client, BIZ, 'T')).resolves.toBe('error');
    expect(logError).toHaveBeenCalled();
});

test('GET /api/queue/availability: validation, 404, success without an account', async () => {
    const bad = await runQueueAvailabilityHttp(new Request('http://x/api/queue/availability?biz_id=nope'));
    expect(bad.status).toBe(400);
    jest.mocked(getServiceClient).mockReturnValue(admin({ businesses: { data: null, error: null } }).client);
    const missing = await runQueueAvailabilityHttp(new Request(`http://x/api/queue/availability?biz_id=${BIZ}`));
    expect(missing.status).toBe(404);
    expect((await missing.json()).message).toBe('Заведение не найдено');
    jest.mocked(getServiceClient).mockReturnValue(admin({ businesses: business({ walk_in_queue_mode: 'off' }) }).client);
    const off = await runQueueAvailabilityHttp(new Request(`http://x/api/queue/availability?biz_id=${BIZ}`));
    expect(off.status).toBe(200);
    expect(await off.json()).toMatchObject({ ok: true, data: { enabled: false, branches: [] } });
});
