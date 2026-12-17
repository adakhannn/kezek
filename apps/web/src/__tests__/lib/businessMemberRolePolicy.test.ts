import {
    canAssignBusinessRole,
    canChangeBusinessMember,
    loadBusinessMemberRoleKeys,
    parseBusinessMemberRoleKey,
    resolveBusinessMemberActor,
} from '@/lib/businessMemberRolePolicy';

describe('businessMemberRolePolicy', () => {
    describe('parseBusinessMemberRoleKey', () => {
        it('accepts only business role keys', () => {
            expect(parseBusinessMemberRoleKey('owner')).toBe('owner');
            expect(parseBusinessMemberRoleKey('staff')).toBe('staff');
            expect(parseBusinessMemberRoleKey('super_admin')).toBeNull();
            expect(parseBusinessMemberRoleKey('OWNER')).toBeNull();
            expect(parseBusinessMemberRoleKey(1)).toBeNull();
            expect(parseBusinessMemberRoleKey(undefined)).toBeNull();
        });
    });

    describe('canAssignBusinessRole', () => {
        it('lets only a super admin assign owner', () => {
            expect(canAssignBusinessRole('super_admin', 'owner')).toBe(true);
            expect(canAssignBusinessRole('owner', 'owner')).toBe(false);
            expect(canAssignBusinessRole('admin', 'owner')).toBe(false);
        });

        it('lets an owner but not an admin assign admin', () => {
            expect(canAssignBusinessRole('owner', 'admin')).toBe(true);
            expect(canAssignBusinessRole('admin', 'admin')).toBe(false);
        });

        it('lets every manager level assign lower roles', () => {
            for (const actor of ['super_admin', 'owner', 'admin'] as const) {
                expect(canAssignBusinessRole(actor, 'manager')).toBe(actor !== 'admin');
                expect(canAssignBusinessRole(actor, 'staff')).toBe(true);
                expect(canAssignBusinessRole(actor, 'client')).toBe(true);
            }
        });
    });

    describe('canChangeBusinessMember', () => {
        it('protects owners from everyone except a super admin', () => {
            expect(canChangeBusinessMember('super_admin', ['owner'])).toBe(true);
            expect(canChangeBusinessMember('owner', ['owner', 'staff'])).toBe(false);
            expect(canChangeBusinessMember('admin', ['owner'])).toBe(false);
        });

        it('protects admins and managers from admins', () => {
            expect(canChangeBusinessMember('owner', ['manager'])).toBe(true);
            expect(canChangeBusinessMember('admin', ['manager', 'staff'])).toBe(false);
            expect(canChangeBusinessMember('owner', ['admin'])).toBe(true);
            expect(canChangeBusinessMember('admin', ['admin'])).toBe(false);
        });

        it('allows changing lower members', () => {
            expect(canChangeBusinessMember('admin', ['staff'])).toBe(true);
            expect(canChangeBusinessMember('admin', [])).toBe(true);
        });
    });

    describe('resolveBusinessMemberActor', () => {
        type Outcome = boolean | 'error' | 'throw';
        function clientWith(results: Record<string, Outcome>) {
            const rpc = jest.fn(async (fn: string, args?: { p_role_key?: string }) => {
                const key = fn === 'has_role' ? `has_role:${args?.p_role_key}` : fn;
                const outcome = results[key] ?? false;
                if (outcome === 'throw') throw new Error('socket hang up');
                if (outcome === 'error') return { data: null, error: { message: 'connection reset', code: '08006' } };
                return { data: outcome, error: null };
            });
            return { rpc } as unknown as Parameters<typeof resolveBusinessMemberActor>[0];
        }
        const resolve = (results: Record<string, Outcome>) => resolveBusinessMemberActor(clientWith(results), 'b', 'u');

        beforeEach(() => { jest.spyOn(console, 'error').mockImplementation(() => undefined); });
        afterEach(() => { jest.restoreAllMocks(); });

        it('returns the highest level the caller holds', async () => {
            await expect(resolve({ is_super_admin: true })).resolves.toEqual({ ok: true, actor: 'super_admin' });
            await expect(resolve({ 'has_role:owner': true, 'has_role:admin': true })).resolves.toEqual({ ok: true, actor: 'owner' });
            await expect(resolve({ 'has_role:admin': true })).resolves.toEqual({ ok: true, actor: 'admin' });
        });

        it('reports a caller without a managing role as allowed-nothing, not as a failure', async () => {
            await expect(resolve({})).resolves.toEqual({ ok: true, actor: null });
        });

        it.each([
            ['is_super_admin error', { is_super_admin: 'error' }],
            ['is_super_admin throw', { is_super_admin: 'throw' }],
            ['owner check error', { 'has_role:owner': 'error' }],
            ['admin check throw', { 'has_role:admin': 'throw' }],
        ] as Array<[string, Record<string, Outcome>]>)('a failed lookup (%s) is lookup_failed, never a denial', async (_name, results) => {
            await expect(resolve(results)).resolves.toEqual({ ok: false, reason: 'lookup_failed' });
        });
    });

    describe('loadBusinessMemberRoleKeys', () => {
        function serviceWith(userRoles: unknown[], roles: unknown[], failRoles = false) {
            const from = jest.fn((table: string) => {
                if (table === 'user_roles') {
                    const chain = {
                        select: () => chain,
                        eq: jest.fn(() => chain),
                        then: (resolve: (v: unknown) => unknown) => resolve({ data: userRoles, error: null }),
                    };
                    return chain;
                }
                return {
                    select: () => ({
                        in: async () => (failRoles ? { data: null, error: { message: 'x' } } : { data: roles, error: null }),
                    }),
                };
            });
            return { from } as unknown as Parameters<typeof loadBusinessMemberRoleKeys>[0];
        }

        it('maps role ids to keys', async () => {
            const result = await loadBusinessMemberRoleKeys(
                serviceWith([{ role_id: 'r1' }, { role_id: 'r2' }], [{ id: 'r1', key: 'owner' }, { id: 'r2', key: 'staff' }]),
                'b',
                'u',
            );
            expect(result).toEqual({ ok: true, keys: ['owner', 'staff'] });
        });

        it('returns no keys for a non-member and fails closed on errors', async () => {
            await expect(loadBusinessMemberRoleKeys(serviceWith([], []), 'b', 'u')).resolves.toEqual({ ok: true, keys: [] });
            await expect(
                loadBusinessMemberRoleKeys(serviceWith([{ role_id: 'r1' }], [], true), 'b', 'u'),
            ).resolves.toEqual({ ok: false });
        });
    });
});
