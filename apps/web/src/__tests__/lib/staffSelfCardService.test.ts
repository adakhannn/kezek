/**
 * @jest-environment node
 */
jest.mock('@/lib/staffSchedule', () => ({ initializeStaffSchedule: jest.fn(async () => ({ success: true, daysCreated: 14 })) }));
jest.mock('@/lib/log', () => ({ logDebug: jest.fn(), logError: jest.fn(), logWarn: jest.fn() }));

import { createTableMock, expectBusinessScoped, type RecordedQuery } from '../api/testHelpers';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { runSelfStaffCard } from '@/lib/staffSelfCardService';
import { initializeStaffSchedule } from '@/lib/staffSchedule';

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
    });
    client.auth.admin.getUserById.mockResolvedValue({ data: { user: { id: ownerId, email: 'owner@example.com', phone: '996700111222', user_metadata: {} } }, error: null });
    return client;
}

const run = (client: ReturnType<typeof admin>, overrides: Partial<Parameters<typeof runSelfStaffCard>[0]> = {}) =>
    runSelfStaffCard({ admin: client as never, bizId, userId: ownerId, business, ...overrides });

describe('runSelfStaffCard («Я сам работаю мастером»)', () => {
    const OLD_FLAG = process.env.SCHEDULE_V2_ENABLED;
    beforeEach(() => {
        jest.clearAllMocks();
        process.env.SCHEDULE_V2_ENABLED = 'true';
    });
    afterAll(() => {
        process.env.SCHEDULE_V2_ENABLED = OLD_FLAG;
    });

    test('creates a card linked to the owner and never touches roles: the owner role is kept', async () => {
        const client = admin();

        const result = await run(client);

        expect(result).toEqual({ ok: true, data: { staff_id: 'card-1', status: 'created' } });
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
        // The explicit model assigns no hours.
        expect(initializeStaffSchedule).not.toHaveBeenCalled();
    });

    test('idempotent: an active card is returned as is, nothing is written', async () => {
        const client = admin({ ownCard: { id: 'card-1', is_active: true } });

        const first = await run(client);
        const second = await run(client);

        expect(first).toEqual({ ok: true, data: { staff_id: 'card-1', status: 'already_active' } });
        expect(second).toEqual(first);
        expect(client.queries.some((q) => has(q, 'insert') || has(q, 'update'))).toBe(false);
    });

    test('an inactive own card is reactivated instead of a second card', async () => {
        const client = admin({ ownCard: { id: 'card-old', is_active: false } });

        const result = await run(client);

        expect(result).toEqual({ ok: true, data: { staff_id: 'card-old', status: 'reactivated' } });
        const update = client.queries.find((q) => q.table === 'staff' && has(q, 'update'));
        expect(argOf(update, 'update')).toEqual({ is_active: true });
        expect(update?.calls).toContainEqual(['eq', 'id', 'card-old']);
        expect(client.queries.some((q) => has(q, 'insert'))).toBe(false);
    });

    test('a concurrent tap (staff_user_business_unique) returns the card the other tap made', async () => {
        const client = admin({ insert: { error: { code: '23505', message: 'duplicate key' } }, ownCardAfterRace: { id: 'card-race', is_active: true } });

        expect(await run(client)).toEqual({ ok: true, data: { staff_id: 'card-race', status: 'already_active' } });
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

    test('the legacy model fills the first two weeks, as for any new master', async () => {
        process.env.SCHEDULE_V2_ENABLED = 'false';
        await run(admin());
        expect(initializeStaffSchedule).toHaveBeenCalledWith(expect.anything(), bizId, 'card-1', 'branch-1');
    });

    test('a chosen branch is used when it is active in the business', async () => {
        const client = admin();
        await run(client, { branchId: 'branch-1' });
        expect(client.queries.find((q) => q.table === 'branches')?.calls).toContainEqual(['eq', 'id', 'branch-1']);
    });
});
