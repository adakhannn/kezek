import type { UserRoleProfile } from '@/lib/authContext';
import {
    countAvailableCabinetTypes,
    getUserRoleProfile,
    getPathForPreferredCabinet,
    pathToPreferredCabinet,
    resolveDefaultDashboard,
    shouldRedirectToSelectBusiness,
} from '@/lib/authContext';

function makeProfile(overrides: Partial<UserRoleProfile> = {}): UserRoleProfile {
    return {
        userId: 'user-1',
        isSuperAdmin: false,
        hasOwnerBiz: false,
        hasManagerRoles: false,
        hasStaff: false,
        isClient: true,
        canAdmin: false,
        canDashboard: false,
        canStaff: false,
        canCabinet: true,
        canAdminister: false,
        businesses: [],
        ...overrides,
    };
}

describe('authContext', () => {
    describe('getUserRoleProfile', () => {
        function createSupabaseMock(overrides: Partial<{
            userId: string | null;
            isSuperAdmin: boolean;
            staffCount: number;
            administeredCount: number;
            ownedBusinesses: Array<{ id: string }>;
            userRolesRows: Array<{ biz_id: string | null; role: { key: string } }>;
        }> = {}) {
            const config = {
                userId: 'user-1',
                isSuperAdmin: false,
                staffCount: 0,
                administeredCount: 0,
                ownedBusinesses: [] as Array<{ id: string }>,
                userRolesRows: [] as Array<{ biz_id: string | null; role: { key: string } }>,
                ...overrides,
            };

            // A count of active cards (ARCH-02): a master of several businesses has one per business.
            const staffQuery = {
                select: jest.fn(),
                eq: jest.fn(),
                then: (resolve: (value: unknown) => unknown) => Promise.resolve({ count: config.staffCount, error: null }).then(resolve),
            };
            staffQuery.select.mockReturnValue(staffQuery);
            staffQuery.eq.mockReturnValue(staffQuery);

            const ownedBusinessesQuery = {
                select: jest.fn(),
                eq: jest.fn(),
            };
            ownedBusinessesQuery.select.mockReturnValue(ownedBusinessesQuery);
            ownedBusinessesQuery.eq.mockResolvedValue({
                data: config.ownedBusinesses,
            });

            const userRolesQuery = {
                select: jest.fn(),
                eq: jest.fn(),
            };
            userRolesQuery.select.mockReturnValue(userRolesQuery);
            userRolesQuery.eq.mockResolvedValue({
                data: config.userRolesRows,
            });

            const from = jest.fn((table: string) => {
                if (table === 'businesses') {
                    return ownedBusinessesQuery;
                }
                if (table === 'staff') {
                    return staffQuery;
                }
                if (table === 'branch_admins') {
                    return { select: () => ({ eq: async () => ({ count: config.administeredCount, error: null }) }) };
                }
                if (table === 'user_roles') {
                    return userRolesQuery;
                }
                throw new Error(`Unexpected table ${table}`);
            });

            const rpc = jest.fn((name: string) => {
                if (name === 'is_super_admin') {
                    return Promise.resolve({ data: config.isSuperAdmin });
                }
                throw new Error(`Unexpected rpc ${name}`);
            });

            return {
                auth: {
                    getUser: jest.fn().mockResolvedValue({
                        data: {
                            user: config.userId ? { id: config.userId } : null,
                        },
                    }),
                },
                from,
                rpc,
            };
        }

        it('returns null when user is not authorized', async () => {
            const supabase = createSupabaseMock({ userId: null });

            await expect(getUserRoleProfile(supabase as never)).resolves.toBeNull();
        });

        it('builds owner-manager profile with owned businesses', async () => {
            const supabase = createSupabaseMock({
                ownedBusinesses: [{ id: 'biz-1' }, { id: 'biz-2' }],
                userRolesRows: [{ biz_id: 'biz-1', role: { key: 'owner' } }],
            });

            const profile = await getUserRoleProfile(supabase as never);

            expect(profile).toMatchObject({
                userId: 'user-1',
                hasOwnerBiz: true,
                hasManagerRoles: true,
                hasStaff: false,
                canDashboard: true,
                canStaff: false,
            });
            expect(profile?.businesses).toEqual([
                { id: 'biz-1', role: 'owner' },
                { id: 'biz-2', role: 'owner' },
            ]);
            // The header of every page waits for this: nothing may be asked after the first five answers (B-102).
            expect(supabase.from.mock.calls.map(([table]) => table)).toEqual(['staff', 'businesses', 'user_roles', 'branch_admins']);
            expect(supabase.rpc).toHaveBeenCalledTimes(1);
        });

        it('includes co-owned businesses from user_roles; the retired role admin counts for nothing', async () => {
            const supabase = createSupabaseMock({
                userRolesRows: [
                    { biz_id: 'biz-3', role: { key: 'owner' } },
                    { biz_id: 'biz-4', role: { key: 'staff' } },
                    { biz_id: 'biz-3', role: { key: 'owner' } },
                    { biz_id: 'biz-6', role: { key: 'admin' } },
                ],
            });

            const profile = await getUserRoleProfile(supabase as never);

            expect(profile?.hasManagerRoles).toBe(true);
            expect(profile?.businesses).toEqual([{ id: 'biz-3', role: 'owner' }]);
        });

        it('a leftover row of the retired role admin (20261231510000) opens no business', async () => {
            const profile = await getUserRoleProfile(createSupabaseMock({
                userRolesRows: [{ biz_id: 'biz-3', role: { key: 'admin' } }],
            }) as never);

            expect(profile?.hasManagerRoles).toBe(false);
            expect(profile?.businesses).toEqual([]);
        });

        it('an administrator of a branch gets the administrator cabinet and no business dashboard', async () => {
            const profile = await getUserRoleProfile(createSupabaseMock({ administeredCount: 1 }) as never);

            expect(profile).toMatchObject({ canAdminister: true, canDashboard: false, canStaff: false, businesses: [] });
            expect(resolveDefaultDashboard(profile!)).toEqual({ path: '/administrator' });
            expect(countAvailableCabinetTypes(profile!)).toBe(2);
            expect(pathToPreferredCabinet('/administrator')).toBe('administrator');
            expect(getPathForPreferredCabinet(profile!, 'administrator')).toBe('/administrator');
            expect(getPathForPreferredCabinet(makeProfile(), 'administrator')).toBeNull();
        });

        it('derives staff access from staff record or staff role key', async () => {
            const fromRecord = await getUserRoleProfile(
                createSupabaseMock({
                    staffCount: 1,
                }) as never,
            );
            const fromRole = await getUserRoleProfile(
                createSupabaseMock({
                    userRolesRows: [{ biz_id: null, role: { key: 'staff' } }],
                }) as never,
            );

            expect(fromRecord).toMatchObject({ hasStaff: true, canStaff: true });
            expect(fromRole).toMatchObject({ hasStaff: true, canStaff: true });
        });

        it('a master of several businesses keeps staff access (ARCH-02)', async () => {
            const profile = await getUserRoleProfile(createSupabaseMock({ staffCount: 2 }) as never);

            expect(profile).toMatchObject({ hasStaff: true, canStaff: true });
        });

        it('does not grant the business dashboard to a super admin', async () => {
            const supabase = createSupabaseMock({
                isSuperAdmin: true,
                userRolesRows: [{ biz_id: 'biz-5', role: { key: 'owner' } }, { biz_id: null, role: { key: 'super_admin' } }],
            });

            const profile = await getUserRoleProfile(supabase as never);

            expect(profile).toMatchObject({
                isSuperAdmin: true,
                canAdmin: true,
                hasManagerRoles: false,
                canDashboard: false,
            });
            expect(profile?.businesses).toEqual([]);
        });
    });

    describe('resolveDefaultDashboard', () => {
        it('returns /cabinet when profile is null', () => {
            expect(resolveDefaultDashboard(null)).toEqual({ path: '/cabinet' });
        });

        it('returns /admin when user is super admin', () => {
            const profile = makeProfile({ isSuperAdmin: true });
            expect(resolveDefaultDashboard(profile)).toEqual({ path: '/admin' });
        });

        it('returns /dashboard when user has manager roles (owner)', () => {
            const profile = makeProfile({ hasOwnerBiz: true, hasManagerRoles: true });
            expect(resolveDefaultDashboard(profile)).toEqual({ path: '/dashboard' });
        });

        it('returns /dashboard when user has manager roles (admin only)', () => {
            const profile = makeProfile({ hasManagerRoles: true, hasOwnerBiz: false });
            expect(resolveDefaultDashboard(profile)).toEqual({ path: '/dashboard' });
        });

        it('returns /staff when user has staff and no manager roles', () => {
            const profile = makeProfile({ hasStaff: true, hasManagerRoles: false });
            expect(resolveDefaultDashboard(profile)).toEqual({ path: '/staff' });
        });

        it('prefers dashboard over staff when user has both', () => {
            const profile = makeProfile({ hasManagerRoles: true, hasStaff: true });
            expect(resolveDefaultDashboard(profile)).toEqual({ path: '/dashboard' });
        });

        it('returns /cabinet for client-only profile', () => {
            const profile = makeProfile({
                isSuperAdmin: false,
                hasOwnerBiz: false,
                hasManagerRoles: false,
                hasStaff: false,
            });
            expect(resolveDefaultDashboard(profile)).toEqual({ path: '/cabinet' });
        });
    });

    describe('shouldRedirectToSelectBusiness', () => {
        it('returns false when user has no manager roles', () => {
            const profile = makeProfile({ hasManagerRoles: false, businesses: [{ id: 'b1', role: 'owner' }, { id: 'b2', role: 'owner' }] });
            expect(shouldRedirectToSelectBusiness(profile, false)).toBe(false);
        });

        it('returns false when user has current business selected', () => {
            const profile = makeProfile({ hasManagerRoles: true, businesses: [{ id: 'b1', role: 'owner' }, { id: 'b2', role: 'owner' }] });
            expect(shouldRedirectToSelectBusiness(profile, true)).toBe(false);
        });

        it('returns false when user has only one business', () => {
            const profile = makeProfile({ hasManagerRoles: true, businesses: [{ id: 'b1', role: 'owner' }] });
            expect(shouldRedirectToSelectBusiness(profile, false)).toBe(false);
        });

        it('returns true when user has multiple businesses and no current selection', () => {
            const profile = makeProfile({
                hasManagerRoles: true,
                businesses: [
                    { id: 'b1', role: 'owner' },
                    { id: 'b2', role: 'admin' },
                ],
            });
            expect(shouldRedirectToSelectBusiness(profile, false)).toBe(true);
        });
    });

    describe('countAvailableCabinetTypes', () => {
        it('counts only available cabinet types', () => {
            expect(countAvailableCabinetTypes(makeProfile({ canCabinet: true }))).toBe(1);
            expect(countAvailableCabinetTypes(makeProfile({ canDashboard: true, canCabinet: true }))).toBe(2);
            expect(countAvailableCabinetTypes(makeProfile({ canAdmin: true, canDashboard: true, canStaff: true, canCabinet: true }))).toBe(4);
        });
    });

    describe('getPathForPreferredCabinet', () => {
        it('returns path when preferred is allowed by profile', () => {
            const profile = makeProfile({ canDashboard: true, canCabinet: true });
            expect(getPathForPreferredCabinet(profile, 'dashboard')).toBe('/dashboard');
            expect(getPathForPreferredCabinet(profile, 'cabinet')).toBe('/cabinet');
        });

        it('returns null when preferred is not allowed by profile', () => {
            const profile = makeProfile({ canCabinet: true, canDashboard: false });
            expect(getPathForPreferredCabinet(profile, 'dashboard')).toBeNull();
            expect(getPathForPreferredCabinet(profile, 'admin')).toBeNull();
        });

        it('returns null for invalid or empty preferred', () => {
            const profile = makeProfile({ canAdmin: true });
            expect(getPathForPreferredCabinet(profile, '')).toBeNull();
            expect(getPathForPreferredCabinet(profile, undefined)).toBeNull();
            expect(getPathForPreferredCabinet(profile, 'invalid')).toBeNull();
        });
    });

    describe('pathToPreferredCabinet', () => {
        it('returns preferred value for known path', () => {
            expect(pathToPreferredCabinet('/admin')).toBe('admin');
            expect(pathToPreferredCabinet('/dashboard')).toBe('dashboard');
            expect(pathToPreferredCabinet('/staff')).toBe('staff');
            expect(pathToPreferredCabinet('/cabinet')).toBe('cabinet');
        });

        it('returns null for unknown path', () => {
            expect(pathToPreferredCabinet('/other')).toBeNull();
        });
    });
});
