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
const ok = (data: unknown): Answer => ({ data, error: null });
const down: Answer = { data: null, error: { message: 'db down' } };

/** `masters`: what public.walk_in_masters_today answers (its rule is checked in scripts/test-queue-and-slots-db.mjs). */
function admin(tables: { businesses: Answer; branches?: Answer }, masters: Answer = ok([])) {
    const calls: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
    const from = jest.fn((table: 'businesses' | 'branches') => {
        const call = { table, filters: [] as Array<[string, unknown]> };
        calls.push(call);
        const answer = tables[table];
        const query: Record<string, unknown> = {
            select: () => query,
            eq: (column: string, value: unknown) => { call.filters.push([column, value]); return query; },
            maybeSingle: async () => answer,
            then: (resolve: (value: Answer | undefined) => unknown) => Promise.resolve(answer).then(resolve),
        };
        return query;
    });
    const rpc = jest.fn(async () => masters);
    return { client: { from, rpc } as unknown as ReturnType<typeof getServiceClient>, calls, rpc };
}

const business = (over: Record<string, unknown> = {}) =>
    ok({ id: BIZ, is_approved: true, walk_in_queue_mode: 'clients', walk_in_requires_shift: true, walk_in_join_radius_m: 500, ...over });
const branches = ok([{ id: B1, lat: 40.5, lon: 72.8 }, { id: B2, lat: null, lon: null }]);

test('the branches where a master still takes people today; the place is asked only for a branch with coordinates', async () => {
    const both = admin({ businesses: business(), branches }, ok([{ branch_id: B2, masters: 1 }, { branch_id: B1, masters: 2 }]));
    await expect(readQueueAvailability(both.client, BIZ, 'T')).resolves.toEqual({
        enabled: true,
        requires_shift: true,
        branches: [
            { branch_id: B1, open_staff: 2, needs_location: true },
            { branch_id: B2, open_staff: 1, needs_location: false },
        ],
    });
    expect(both.rpc).toHaveBeenCalledWith('walk_in_masters_today', { p_biz: BIZ });
    expect(both.calls.find((call) => call.table === 'branches')?.filters).toEqual([['biz_id', BIZ], ['is_active', true]]);

    const noRadius = admin({ businesses: business({ walk_in_join_radius_m: null, walk_in_requires_shift: false }), branches }, ok([{ branch_id: B1, masters: 1 }]));
    await expect(readQueueAvailability(noRadius.client, BIZ, 'T')).resolves.toEqual({
        enabled: true, requires_shift: false, branches: [{ branch_id: B1, open_staff: 1, needs_location: false }],
    });
});

test('a branch nobody is left in is not offered, also where the salon asks for no open shift (an installed app would show it by the setting alone)', async () => {
    const evening = admin({ businesses: business({ walk_in_requires_shift: false }), branches }, ok([{ branch_id: B2, masters: 1 }]));
    await expect(readQueueAvailability(evening.client, BIZ, 'T')).resolves.toMatchObject({ enabled: true, branches: [{ branch_id: B2 }] });
    const night = admin({ businesses: business({ walk_in_requires_shift: false }), branches });
    await expect(readQueueAvailability(night.client, BIZ, 'T')).resolves.toEqual({ enabled: true, requires_shift: false, branches: [] });
});

test('queue off or reception-only: nothing else is read and nothing is told', async () => {
    for (const mode of ['off', 'staff']) {
        const { client, calls, rpc } = admin({ businesses: business({ walk_in_queue_mode: mode }) });
        await expect(readQueueAvailability(client, BIZ, 'T')).resolves.toEqual({ enabled: false, requires_shift: false, branches: [] });
        expect(calls.map((call) => call.table)).toEqual(['businesses']);
        expect(rpc).not.toHaveBeenCalled();
    }
});

test('an unapproved business is not found; a failed read is an error, not a closed queue', async () => {
    await expect(readQueueAvailability(admin({ businesses: business({ is_approved: false }) }).client, BIZ, 'T')).resolves.toBeNull();
    await expect(readQueueAvailability(admin({ businesses: down }).client, BIZ, 'T')).resolves.toBe('error');
    await expect(readQueueAvailability(admin({ businesses: business(), branches: down }).client, BIZ, 'T')).resolves.toBe('error');
    await expect(readQueueAvailability(admin({ businesses: business(), branches }, down).client, BIZ, 'T')).resolves.toBe('error');
    expect(logError).toHaveBeenCalledTimes(3);
});

test('GET /api/queue/availability: validation, 404, success without an account', async () => {
    const bad = await runQueueAvailabilityHttp(new Request('http://x/api/queue/availability?biz_id=nope'));
    expect(bad.status).toBe(400);
    jest.mocked(getServiceClient).mockReturnValue(admin({ businesses: ok(null) }).client);
    const missing = await runQueueAvailabilityHttp(new Request(`http://x/api/queue/availability?biz_id=${BIZ}`));
    expect(missing.status).toBe(404);
    expect((await missing.json()).message).toBe('Заведение не найдено');
    jest.mocked(getServiceClient).mockReturnValue(admin({ businesses: business({ walk_in_queue_mode: 'off' }) }).client);
    const off = await runQueueAvailabilityHttp(new Request(`http://x/api/queue/availability?biz_id=${BIZ}`));
    expect(off.status).toBe(200);
    expect(await off.json()).toMatchObject({ ok: true, data: { enabled: false, branches: [] } });
});
