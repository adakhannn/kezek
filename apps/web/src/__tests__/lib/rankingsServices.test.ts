/**
 * Ratings v2 services (docs/RATINGS_V2.md §3): the push to masters of new top-10 places, the specialty of
 * service writes, the branch city and the owner's opt-out.
 */
import { createBranch } from '@/lib/branchCreateService';
import { updateBranch } from '@/lib/branchUpdateService';
import { updateBusinessContactSettings } from '@/lib/businessContactSettingsService';
import { notifyNewRankingPlaces } from '@/lib/rankings/rankingComputeService';
import { createServiceRouteEntry } from '@/lib/serviceCreateRouteService';
import { runServiceUpdateFlow } from '@/lib/serviceUpdateRouteService';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn(), logInfo: jest.fn() }));
jest.mock('@/lib/env', () => ({ getExpoAccessToken: () => '' }));

type Result = { data: unknown; error: unknown };
type Call = { table: string; method: string; args: unknown[] };

function fakeAdmin(results: Record<string, Result>, rpcResult: Result = { data: null, error: null }) {
    const calls: Call[] = [];
    const from = jest.fn((table: string) => {
        const chain: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'lte', 'gte', 'in', 'is', 'order', 'limit', 'update', 'insert', 'delete', 'single']) {
            chain[method] = (...args: unknown[]) => {
                calls.push({ table, method, args });
                return method === 'single' ? Promise.resolve(results[table] ?? { data: null, error: null }) : chain;
            };
        }
        chain.maybeSingle = () => Promise.resolve(results[table] ?? { data: null, error: null });
        chain.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) =>
            Promise.resolve(results[table] ?? { data: [], error: null }).then(resolve, reject);
        return chain;
    });
    const rpc = jest.fn(() => Promise.resolve(rpcResult));
    return { client: { from, rpc } as never, calls, rpc };
}

const rankingRow = (id: string, userId: string | null, optIn = true) => ({
    id,
    place: 2,
    period_kind: 'month',
    period_start: '2026-11-01',
    city: 'osh',
    staff_id: `staff-${id}`,
    specialties: { slug: 'barber', name_ru: 'Барбер', name_ky: 'Барбер', name_en: 'Barber' },
    staff: { user_id: userId, ranking_opt_in: optIn, is_active: true },
});

describe('notifyNewRankingPlaces', () => {
    test('one push per device of a consenting master in their language; every row is marked notified', async () => {
        const admin = fakeAdmin({
            staff_rankings: { data: [rankingRow('r1', 'user-1'), rankingRow('r2', null), rankingRow('r3', 'user-3', false)], error: null },
            account_deletion_requests: { data: [], error: null },
            push_tokens: { data: [{ user_id: 'user-1', token: 'ExponentPushToken[aaaaaaaaaaaa]' }, { user_id: 'user-1', token: 'ExponentPushToken[bbbbbbbbbbbb]' }], error: null },
            profiles: { data: [{ id: 'user-1', preferred_locale: 'en' }], error: null },
        });
        const fetchImpl = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({ data: [{ status: 'ok', id: 't1' }, { status: 'error', details: { error: 'DeviceNotRegistered' } }] }),
        });

        const result = await notifyNewRankingPlaces(admin.client, 'month', '2026-11-01', fetchImpl as never);

        expect(result).toEqual({ ok: true, data: { rows: 3, pushed: 1, failed: 1 } });
        const [, init] = fetchImpl.mock.calls[0];
        const messages = JSON.parse(init.body);
        expect(messages).toHaveLength(2);
        expect(messages[0]).toMatchObject({
            to: 'ExponentPushToken[aaaaaaaaaaaa]',
            title: 'You are in the Kelchi top masters ranking',
            body: 'No. 2 · Barber · Osh · 11/2026',
            data: { type: 'ranking', periodKind: 'month', periodStart: '2026-11-01', city: 'osh', specialty: 'barber', place: 2 },
        });
        // The unregistered device is forgotten; all three rows are marked so a rerun does not notify again.
        expect(admin.calls).toContainEqual({ table: 'push_tokens', method: 'delete', args: [] });
        expect(admin.calls).toContainEqual({ table: 'staff_rankings', method: 'in', args: ['id', ['r1', 'r2', 'r3']] });
    });

    test('rows are claimed atomically before any push; nothing claimed = no push', async () => {
        const admin = fakeAdmin({ staff_rankings: { data: [], error: null } });
        const fetchImpl = jest.fn();
        expect(await notifyNewRankingPlaces(admin.client, 'year', '2026-01-01', fetchImpl as never)).toEqual({ ok: true, data: { rows: 0, pushed: 0, failed: 0 } });
        expect(fetchImpl).not.toHaveBeenCalled();
        // One UPDATE ... WHERE notified_at IS NULL RETURNING id: a concurrent run claims nothing twice.
        const claim = admin.calls.filter((call) => call.table === 'staff_rankings').map((call) => call.method);
        expect(claim.slice(0, 6)).toEqual(['update', 'eq', 'eq', 'lte', 'is', 'select']);
        expect(admin.calls).toContainEqual({ table: 'staff_rankings', method: 'is', args: ['notified_at', null] });
        expect(admin.calls.some((call) => call.method === 'in')).toBe(false);
    });

    test('a failed Expo request is counted, never thrown, and rows are still marked', async () => {
        const admin = fakeAdmin({
            staff_rankings: { data: [rankingRow('r1', 'user-1')], error: null },
            account_deletion_requests: { data: [], error: null },
            push_tokens: { data: [{ user_id: 'user-1', token: 'ExponentPushToken[aaaaaaaaaaaa]' }], error: null },
            profiles: { data: [], error: null },
        });
        const fetchImpl = jest.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({}) });
        expect(await notifyNewRankingPlaces(admin.client, 'month', '2026-11-01', fetchImpl as never)).toEqual({ ok: true, data: { rows: 1, pushed: 0, failed: 1 } });
        expect(admin.calls).toContainEqual({ table: 'staff_rankings', method: 'update', args: [expect.objectContaining({ notified_at: expect.any(String) })] });
    });
});

describe('service specialty (docs/RATINGS_V2.md §3)', () => {
    const base = { name_ru: 'Стрижка', duration_min: 30, price_from: 500, price_to: 800, branch_ids: ['b1'] };

    test('create writes specialty_id into every branch copy; an unknown slug is 400', async () => {
        const admin = fakeAdmin({
            specialties: { data: { id: 'sp-hair' }, error: null },
            branches: { data: [{ id: 'b1' }], error: null },
            services: { data: [{ id: 's1', branch_id: 'b1' }], error: null },
        });
        const ok = await createServiceRouteEntry({ admin: admin.client, bizId: 'biz', body: { ...base, specialty: 'hair' } });
        expect(ok.ok).toBe(true);
        expect(admin.calls).toContainEqual({ table: 'services', method: 'insert', args: [[expect.objectContaining({ branch_id: 'b1', specialty_id: 'sp-hair' })]] });

        const bad = await createServiceRouteEntry({ admin: admin.client, bizId: 'biz', body: { ...base, specialty: 'astronaut' } });
        expect(bad).toMatchObject({ ok: false, error: 'invalid_specialty', status: 400 });

        const none = fakeAdmin({ branches: { data: [{ id: 'b1' }], error: null }, services: { data: [], error: null } });
        await createServiceRouteEntry({ admin: none.client, bizId: 'biz', body: base });
        expect(none.calls).toContainEqual({ table: 'services', method: 'insert', args: [[expect.objectContaining({ specialty_id: null })]] });
        expect(none.calls.some((call) => call.table === 'specialties')).toBe(false);
    });

    test('update: a slug sets the group, null clears it, omitted keeps it', async () => {
        const body = { ...base, active: true };
        for (const [specialty, expected] of [['barber', { p_specialty: 'barber' }], [null, { p_specialty: '' }]] as const) {
            const admin = fakeAdmin({});
            await runServiceUpdateFlow({ admin: admin.client, bizId: 'biz', serviceId: 's1', body: { ...body, specialty } });
            expect(admin.rpc).toHaveBeenCalledWith('update_service_group', expect.objectContaining(expected));
        }
        const kept = fakeAdmin({});
        await runServiceUpdateFlow({ admin: kept.client, bizId: 'biz', serviceId: 's1', body });
        expect((kept.rpc.mock.calls[0] as unknown[])[1]).not.toHaveProperty('p_specialty');

        const invalid = fakeAdmin({});
        expect(await runServiceUpdateFlow({ admin: invalid.client, bizId: 'biz', serviceId: 's1', body: { ...body, specialty: 'x' } }))
            .toMatchObject({ ok: false, error: 'invalid_specialty', status: 400 });
        expect(invalid.rpc).not.toHaveBeenCalled();
        const refused = fakeAdmin({}, { data: null, error: { message: 'INVALID_SPECIALTY' } });
        expect(await runServiceUpdateFlow({ admin: refused.client, bizId: 'biz', serviceId: 's1', body: { ...body, specialty: 'other' } }))
            .toMatchObject({ ok: false, error: 'invalid_specialty', status: 400 });
    });
});

describe('branch city (docs/RATINGS_V2.md §3)', () => {
    test('create takes the city from the coordinates unless it is given', async () => {
        const derived = fakeAdmin({ branches: { data: { id: 'new' }, error: null } });
        await createBranch({ admin: derived.client, bizId: 'biz', body: { name: 'Центр', lat: 40.53, lon: 72.8, directory_links: { instagram: 'https://instagram.com/x' } } });
        expect(derived.calls).toContainEqual({ table: 'branches', method: 'insert', args: [expect.objectContaining({ city: 'osh' })] });

        const explicit = fakeAdmin({ branches: { data: { id: 'new' }, error: null } });
        await createBranch({ admin: explicit.client, bizId: 'biz', body: { name: 'Центр', lat: 40.53, lon: 72.8, city: 'other', directory_links: { instagram: 'https://instagram.com/x' } } });
        expect(explicit.calls).toContainEqual({ table: 'branches', method: 'insert', args: [expect.objectContaining({ city: 'other' })] });

        expect(await createBranch({ admin: explicit.client, bizId: 'biz', body: { name: 'Центр', city: 'tokyo' } }))
            .toMatchObject({ ok: false, error: 'validation', status: 400 });
    });

    test('update: the owner sets or clears the city; new coordinates fill an empty one only', async () => {
        const set = fakeAdmin({ branches: { data: { id: 'b1', biz_id: 'biz', city: 'osh' }, error: null } });
        await updateBranch({ admin: set.client as never, branchId: 'b1', bizId: 'biz', body: { city: 'bishkek' } });
        expect(set.calls).toContainEqual({ table: 'branches', method: 'update', args: [expect.objectContaining({ city: 'bishkek' })] });

        const kept = fakeAdmin({ branches: { data: { id: 'b1', biz_id: 'biz', city: 'other' }, error: null } });
        await updateBranch({ admin: kept.client as never, branchId: 'b1', bizId: 'biz', body: { lat: 42.87, lon: 74.59 } });
        expect(kept.calls).toContainEqual({ table: 'branches', method: 'update', args: [expect.not.objectContaining({ city: expect.anything() })] });

        const filled = fakeAdmin({ branches: { data: { id: 'b1', biz_id: 'biz', city: null }, error: null } });
        await updateBranch({ admin: filled.client as never, branchId: 'b1', bizId: 'biz', body: { lat: 42.87, lon: 74.59 } });
        expect(filled.calls).toContainEqual({ table: 'branches', method: 'update', args: [expect.objectContaining({ city: 'bishkek' })] });

        const invalid = fakeAdmin({});
        expect(await updateBranch({ admin: invalid.client as never, branchId: 'b1', bizId: 'biz', body: { city: 'tokyo' } as never }))
            .toMatchObject({ ok: false, error: 'validation', status: 400 });
    });
});

describe('owner opt-out (docs/RATINGS_V2.md §3)', () => {
    test('rankingOptOut is saved as businesses.ranking_opt_out', async () => {
        const admin = fakeAdmin({ businesses: { data: { ranking_opt_out: true }, error: null } });
        const result = await updateBusinessContactSettings({ admin: admin.client, bizId: 'biz', input: { rankingOptOut: true } });
        expect(result).toMatchObject({ ok: true, data: { ranking_opt_out: true } });
        expect(admin.calls).toContainEqual({ table: 'businesses', method: 'update', args: [{ ranking_opt_out: true }] });
        expect(await updateBusinessContactSettings({ admin: admin.client, bizId: 'biz', input: { rankingOptOut: 'yes' } }))
            .toMatchObject({ ok: false, status: 400 });
    });
});
