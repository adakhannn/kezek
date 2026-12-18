/**
 * Business member mutations (grant / revoke / demote) check the caller with the session client:
 * super admin, or owner/admin of the business. 401 without a session, 403 when the caller holds none of
 * those roles, 503 `service_unavailable` when a role lookup itself fails (an unknown answer must not
 * read as "no access"). No privileged client is touched before the gate passes.
 */
jest.mock('@/lib/supabaseHelpers', () => ({
    createSupabaseServerClient: jest.fn(),
    createSupabaseAdminClient: jest.fn(),
}));

import { createTableMock } from '../testHelpers';

import { POST as demote } from '@/app/admin/api/businesses/[id]/members/demote/route';
import { POST as grant } from '@/app/admin/api/businesses/[id]/members/grant/route';
import { POST as revoke } from '@/app/admin/api/businesses/[id]/members/revoke/route';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';

const BIZ_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '33333333-3333-4333-8333-333333333333';

type Scenario = 'no-session' | 'super-error' | 'super-throw' | 'owner-error' | 'admin-error' | 'not-a-manager';

function setup(scenario: Scenario) {
    const failure = { data: null, error: { message: 'connection reset', code: '08006' } };
    const client = {
        auth: {
            getUser: jest.fn(async () => (scenario === 'no-session'
                ? { data: { user: null }, error: null }
                : { data: { user: { id: 'caller' } }, error: null })),
        },
        from: jest.fn(() => { throw new Error('data read before the role gate'); }),
        rpc: jest.fn(async (fn: string, args?: { p_role_key?: string }) => {
            if (fn === 'is_super_admin') {
                if (scenario === 'super-throw') throw new Error('socket hang up');
                return scenario === 'super-error' ? failure : { data: false, error: null };
            }
            if (fn === 'has_role') {
                if (scenario === 'owner-error' && args?.p_role_key === 'owner') return failure;
                if (scenario === 'admin-error' && args?.p_role_key === 'admin') return failure;
                return { data: false, error: null };
            }
            throw new Error(`unexpected rpc ${fn}`);
        }),
    };
    const privileged = {
        from: jest.fn(() => { throw new Error('privileged read before the role gate'); }),
        rpc: jest.fn(),
    };
    jest.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
    jest.mocked(createSupabaseAdminClient).mockReturnValue(privileged as never);
    return { client, privileged };
}

const routes: Array<[string, (req: Request, context: unknown) => Promise<Response>]> = [
    ['grant', grant],
    ['revoke', revoke],
    ['demote', demote],
];

const expected: Array<[Scenario, number, string]> = [
    ['no-session', 401, 'auth'],
    ['super-error', 503, 'service_unavailable'],
    ['super-throw', 503, 'service_unavailable'],
    ['owner-error', 503, 'service_unavailable'],
    ['admin-error', 503, 'service_unavailable'],
    ['not-a-manager', 403, 'forbidden'],
];

describe('retired roles', () => {
    function superAdmin() {
        const { client } = setup('not-a-manager');
        client.rpc.mockImplementation(async (fn: string) => ({ data: fn === 'is_super_admin', error: null }));
        const privileged = createTableMock({
            user_roles: { data: [{ role_id: 'role-admin' }] },
            roles: (query) => ({ data: query.calls.some(([method]) => method === 'in') ? [{ id: 'role-admin', key: 'admin' }] : { id: 'role-admin' } }),
        });
        jest.mocked(createSupabaseAdminClient).mockReturnValue(privileged as never);
        return { privileged };
    }
    const call = (handler: (req: Request, context: unknown) => Promise<Response>, role_key: string) => handler(
        new Request(`http://localhost/admin/api/businesses/${BIZ_ID}/members/x`, { method: 'POST', body: JSON.stringify({ user_id: USER_ID, role_key }) }),
        { params: Promise.resolve({ id: BIZ_ID }) },
    );

    test('manager is not a role any more (20261231330100): neither given nor named', async () => {
        const { privileged } = superAdmin();
        for (const handler of [grant, revoke]) {
            const response = await call(handler, 'manager');
            expect(response.status).toBe(400);
            expect(await response.json()).toEqual({ ok: false, error: 'bad role_key' });
        }
        expect(privileged.queries).toEqual([]);
    });

    test.each(['admin'])('%s: the platform admin gives no new one and still removes an existing one', async (role) => {
        const { privileged } = superAdmin();
        const granted = await call(grant, role);
        expect(granted.status).toBe(403);
        expect(await granted.json()).toEqual({ ok: false, error: 'forbidden_role' });
        expect(privileged.queries).toEqual([]);

        expect((await call(revoke, role)).status).toBe(200);
        expect(privileged.queries.some((query) => query.table === 'user_roles' && query.calls.some(([method]) => method === 'delete'))).toBe(true);
    });

    test('staff is still given', async () => {
        const { privileged } = superAdmin();
        expect((await call(grant, 'staff')).status).toBe(200);
        expect(privileged.queries.some((query) => query.calls.some(([method]) => method === 'insert'))).toBe(true);
    });
});

describe.each(routes)('business member %s role gate', (_name, handler) => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test.each(expected)('%s answers %i %s without touching data', async (scenario, status, error) => {
        const { client, privileged } = setup(scenario);
        const response = await handler(
            new Request(`http://localhost/admin/api/businesses/${BIZ_ID}/members/x`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ user_id: USER_ID, role_key: 'staff' }),
            }),
            { params: Promise.resolve({ id: BIZ_ID }) },
        );

        expect(response.status).toBe(status);
        const body = (await response.json()) as { ok?: boolean; error?: string };
        expect(body).toMatchObject({ ok: false, error });
        expect(JSON.stringify(body)).not.toContain('connection reset');
        expect(JSON.stringify(body)).not.toContain('socket hang up');
        expect(client.from).not.toHaveBeenCalled();
        expect(privileged.from).not.toHaveBeenCalled();
        expect(privileged.rpc).not.toHaveBeenCalled();
    });
});
