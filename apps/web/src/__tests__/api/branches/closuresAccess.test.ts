/**
 * Who reaches /api/branches/closures, with the real rule of the managers' cabinet (getBizContextForManagers). An administrator holds a row of
 * branch_admins and nothing else: the schedule is closed to them (docs/ADMINISTRATOR.md), also when their last business is chosen. The database
 * would answer every command here, so only the route can refuse; it refuses them too (scripts/sql/probe-branch-closures.sql). The retired key
 * manager (20261231330100) opens nothing: a row with it is refused like a stranger.
 */
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn(), createSupabaseAdminClient: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({ RateLimitConfigs: { normal: {} }, withRateLimit: (_req: unknown, _config: unknown, run: () => unknown) => run() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()), cookies: jest.fn(async () => ({ get: () => undefined, getAll: () => [] })) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { GET, PATCH, POST } from '@/app/api/branches/closures/route';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

const BIZ = '33333333-3333-4333-8333-333333333333';
const BRANCH = '11111111-1111-4111-8111-111111111111';
type Row = Record<string, unknown>;
const ROLES = ['owner', 'admin', 'manager', 'staff', 'client'].map((key) => ({ id: `role-${key}`, key }));
let user: string | null;
let tables: Record<string, Row[]>;

/** Equality and lists are applied, the joined role and business are filled in; anything the rule asks for and this test does not know stays empty. */
function from(table: string) {
    let rows = (tables[table] ?? []).map((row): Row => ({
        ...row, role: ROLES.find(({ id }) => id === row.role_id) ?? null, business: tables.businesses.find(({ id }) => id === row.biz_id) ?? null,
    }));
    const query: Record<string, unknown> = {};
    for (const name of ['select', 'order', 'limit', 'not', 'is']) query[name] = () => query;
    query.eq = (column: string, value: unknown) => { if (!column.includes('.')) rows = rows.filter((row) => row[column] === value); return query; };
    query.in = (column: string, values: unknown[]) => { if (!column.includes('.')) rows = rows.filter((row) => values.includes(row[column])); return query; };
    query.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
    query.then = (done: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(done);
    return query;
}
const commands = jest.fn();
const rpc = jest.fn(async (name: string, args?: Row) => {
    if (!/closures|close_branches/.test(name)) return { data: false, error: null };
    commands(name, args);
    return { data: { today: '2026-12-17', items: [], ids: ['x'], open_bookings: 0, opened: 1 }, error: null };
});

beforeEach(() => {
    jest.clearAllMocks();
    tables = {
        roles: ROLES,
        businesses: [{ id: BIZ, owner_id: 'owner', slug: 'salon', name: 'Салон' }],
        branch_admins: [{ user_id: 'administrator', branch_id: BRANCH }, { user_id: 'administrator-master', branch_id: BRANCH }],
        user_roles: [['co-owner', 'owner'], ['role-admin', 'admin'], ['manager', 'manager'], ['administrator-master', 'staff'], ['master', 'staff'], ['client', 'client']]
            .map(([user_id, key]) => ({ user_id, biz_id: BIZ, role_id: `role-${key}` })),
        user_current_business: ['owner', 'co-owner', 'role-admin', 'manager', 'administrator', 'administrator-master', 'master', 'client', 'stranger'].map((user_id) => ({ user_id, biz_id: BIZ })),
    };
    const client = { from, rpc, auth: { getUser: async () => ({ data: { user: user ? { id: user } : null }, error: null }) } };
    jest.mocked(getServiceClient).mockReturnValue(client as never);
    jest.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
    jest.mocked(createSupabaseAdminClient).mockReturnValue(client as never);
});

const send = (run: typeof POST, method: string, body: object) => run(new Request('http://localhost/api/branches/closures', { method, body: JSON.stringify(body) }));
const CALLS: Array<[string, () => Promise<Response>]> = [
    ['read', () => GET(new Request('http://localhost/api/branches/closures'))],
    ['close', () => send(POST, 'POST', { branchIds: [BRANCH], from: '2099-01-01', to: '2099-01-02' })],
    ['open', () => send(PATCH, 'PATCH', { ids: [BRANCH] })],
];

describe.each(CALLS)('%s', (_name, run) => {
    test.each(['owner', 'co-owner'])('%s', async (who) => {
        user = who;
        expect((await run()).status).toBe(200);
        expect(commands).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ p_actor: who, p_biz: BIZ }));
    });

    // role-admin: the business-wide role admin, retired in 20261231510000 (audit A11), like manager before it.
    test.each([['role-admin', 403], ['manager', 403], ['administrator', 403], ['administrator-master', 403], ['master', 403], ['client', 403], ['stranger', 403], [null, 401]])('%s is refused', async (who, status) => {
        user = who;
        expect((await run()).status).toBe(status);
        expect(commands).not.toHaveBeenCalled();
    });
});
