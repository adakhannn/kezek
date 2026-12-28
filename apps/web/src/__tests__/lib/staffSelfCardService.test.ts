/**
 * @jest-environment node
 */
jest.mock('@/lib/log', () => ({ logDebug: jest.fn(), logError: jest.fn(), logWarn: jest.fn() }));

import { createTableMock, expectBusinessScoped, type RecordedQuery } from '../api/testHelpers';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { NO_CARD_SETUP } from '@/lib/newCardSetup';
import { runSelfStaffCard } from '@/lib/staffSelfCardService';

const has = (query: RecordedQuery, method: string) => query.calls.some(([name]) => name === method);
const argOf = (query: RecordedQuery | undefined, method: string) => query?.calls.find(([name]) => name === method)?.[1];

const bizId = 'biz-1';
const ownerId = 'owner-1';
const business = { id: bizId, owner_id: ownerId };

function admin({
    ownCard = null as unknown,
    branches = [{ id: 'branch-1' }] as unknown[],
    insert = { data: { id: 'card-1' } } as { data?: unknown; error?: unknown },
    ownCardAfterRace = null as unknown,
} = {}) {
    let ownCardReads = 0;
    const client = createTableMock({
        staff: (query) => {
            if (has(query, 'insert')) return insert;
            if (has(query, 'update')) return { data: null };
            ownCardReads += 1;
            return { data: ownCardReads > 1 && ownCardAfterRace ? ownCardAfterRace : ownCard };
        },
        branches: { data: branches },
        profiles: { data: { full_name: 'Айбек Асанов', phone: '+996700111222' } },
        staff_branch_assignments: { data: null },
        services: { data: [{ id: 'service-1' }, { id: 'service-2' }] },
        service_staff: { data: null },
        branch_working_hours: { data: [1, 2].map((day) => ({ day_of_week: day, intervals: [{ start: '09:00', end: '20:00' }], breaks: [] })) },
        businesses: { data: { tz: 'Asia/Bishkek' } },
    });
    client.rpc.mockResolvedValue({ data: { ok: true }, error: null });
    client.auth.admin.getUserById.mockResolvedValue({ data: { user: { id: ownerId, email: 'owner@example.com', phone: '996700111222', user_metadata: {} } }, error: null });
    return client;
}

const run = (client: ReturnType<typeof admin>, overrides: Partial<Parameters<typeof runSelfStaffCard>[0]> = {}) =>
    runSelfStaffCard({ admin: client as never, bizId, userId: ownerId, business, ...overrides });

describe('runSelfStaffCard («Я тоже работаю мастером»)', () => {
    beforeEach(() => jest.clearAllMocks());

    test('creates a card linked to the owner and never touches roles: the owner role is kept', async () => {
        const client = admin();

        const result = await run(client);

        expect(result).toEqual({ ok: true, data: { staff_id: 'card-1', status: 'created', ...NO_CARD_SETUP } });
        const insert = client.queries.find((q) => q.table === 'staff' && has(q, 'insert'));
        expect(argOf(insert, 'insert')).toMatchObject({
            biz_id: bizId, branch_id: 'branch-1', user_id: ownerId, full_name: 'Айбек Асанов', phone: '+996700111222', is_active: true,
        });
        // The staff role comes from the staff_ensure_staff_role trigger (ON CONFLICT DO NOTHING): no
        // role row is written, changed or removed here.
        expect(client.queries.map((q) => q.table)).not.toContain('user_roles');
        expect(client.queries.map((q) => q.table)).not.toContain('user_global_roles');
        expect(client.queries.some((q) => has(q, 'delete'))).toBe(false);
        expect(argOf(client.queries.find((q) => q.table === 'staff_branch_assignments'), 'insert')).toMatchObject({ staff_id: 'card-1', branch_id: 'branch-1' });
        expectBusinessScoped(client, 'staff', bizId);
        expectBusinessScoped(client, 'branches', bizId);
        // An older app does not say that the card gets services and hours, so nothing is set.
        expect(client.queries.map((q) => q.table)).not.toContain('service_staff');
        expect(client.rpc).not.toHaveBeenCalled();
    });

    test('asked to set the card up: every service of the branch, the hours of the branch as the week', async () => {
        const client = admin();

        expect(await run(client, { setUp: true })).toEqual({
            ok: true,
            data: { staff_id: 'card-1', status: 'created', services_linked: 2, schedule_initialized: true, schedule_days_created: 2, schedule_error: null },
        });
        expect(argOf(client.queries.find((q) => q.table === 'service_staff'), 'upsert')).toEqual([
            { service_id: 'service-1', staff_id: 'card-1', is_active: true }, { service_id: 'service-2', staff_id: 'card-1', is_active: true },
        ]);
        expect(client.rpc).toHaveBeenCalledWith('publish_staff_schedule', expect.objectContaining({ p_staff: 'card-1', p_actor: ownerId, p_branch: 'branch-1' }));
    });

    test('a card that was there before keeps its own services and week', async () => {
        for (const ownCard of [{ id: 'card-1', is_active: true }, { id: 'card-1', is_active: false }]) {
            const client = admin({ ownCard });
            await run(client, { setUp: true });
            expect(client.queries.map((q) => q.table)).not.toContain('service_staff');
            expect(client.rpc).not.toHaveBeenCalled();
        }
    });

    test('idempotent: an active card is returned as is, nothing is written', async () => {
        const client = admin({ ownCard: { id: 'card-1', is_active: true } });

        const first = await run(client);
        const second = await run(client);

        expect(first).toEqual({ ok: true, data: { staff_id: 'card-1', status: 'already_active', ...NO_CARD_SETUP } });
        expect(second).toEqual(first);
        expect(client.queries.some((q) => has(q, 'insert') || has(q, 'update'))).toBe(false);
    });

    test('an inactive own card is reactivated instead of a second card', async () => {
        const client = admin({ ownCard: { id: 'card-old', is_active: false } });

        const result = await run(client);

        expect(result).toEqual({ ok: true, data: { staff_id: 'card-old', status: 'reactivated', ...NO_CARD_SETUP } });
        const update = client.queries.find((q) => q.table === 'staff' && has(q, 'update'));
        expect(argOf(update, 'update')).toEqual({ is_active: true });
        expect(update?.calls).toContainEqual(['eq', 'id', 'card-old']);
        expect(client.queries.some((q) => has(q, 'insert'))).toBe(false);
    });

    test('a concurrent tap (staff_user_business_unique) returns the card the other tap made', async () => {
        const client = admin({ insert: { error: { code: '23505', message: 'duplicate key' } }, ownCardAfterRace: { id: 'card-race', is_active: true } });

        expect(await run(client)).toEqual({ ok: true, data: { staff_id: 'card-race', status: 'already_active', ...NO_CARD_SETUP } });
    });

    test('only the owner of the business', async () => {
        const client = admin();

        const manager = await run(client, { userId: 'manager-1' });
        const noBusiness = await run(client, { business: null });

        for (const result of [manager, noBusiness]) {
            expect(result).toEqual({ ok: false, status: 403, error: 'forbidden', message: serverStaffRu['server.staff.selfStaffOwnerOnly'] });
        }
        expect(client.queries).toHaveLength(0);
    });

    test('without an active branch nothing is created', async () => {
        const client = admin({ branches: [] });

        expect(await run(client)).toEqual({ ok: false, status: 400, error: 'validation', message: serverStaffRu['server.staff.selfStaffNoBranch'] });
        expect(client.queries.some((q) => has(q, 'insert'))).toBe(false);
    });

    test('a chosen branch is used when it is active in the business', async () => {
        const client = admin();
        await run(client, { branchId: 'branch-1' });
        expect(client.queries.find((q) => q.table === 'branches')?.calls).toContainEqual(['eq', 'id', 'branch-1']);
    });
});
