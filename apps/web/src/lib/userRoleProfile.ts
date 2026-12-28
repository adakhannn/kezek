import type { SupabaseClient } from '@supabase/supabase-js';

import { hasBusinessDashboardAccess } from './cabinetAccess';
import { getUserAndReadAhead } from './callerAhead';

// The business-wide role admin was retired (20261231510000, audit A11) and manager before it: only an owner by the role manages.
// The app's contract (mobileManagerService) still types the role 'owner' | 'admin'; the site only ever produces 'owner'.
export const MANAGER_ROLE_KEYS = new Set(['owner']);
const STAFF_ROLE_KEY = 'staff';

export type ManagerRoleKey = 'owner';

export type BusinessWithRole = { id: string; role: ManagerRoleKey };

export interface UserRoleProfile {
    userId: string;
    isSuperAdmin: boolean;
    hasOwnerBiz: boolean;
    hasManagerRoles: boolean;
    hasStaff: boolean;
    isClient: boolean;
    canAdmin: boolean;
    canDashboard: boolean;
    canStaff: boolean;
    /** Administrator of at least one branch (branch_admins): the cabinet /administrator. */
    canAdminister: boolean;
    canCabinet: boolean;
    businesses: BusinessWithRole[];
}

/** The role profile of the caller of `supabase` (their own session, RLS), or null for a guest. */
export async function getUserRoleProfile(
    supabase: SupabaseClient,
): Promise<UserRoleProfile | null> {
    const { data, ahead } = await getUserAndReadAhead(supabase, (userId) => readUserRoleProfile(supabase, userId));
    if (!data?.user?.id) return null;
    return ahead ?? readUserRoleProfile(supabase, data.user.id);
}

/**
 * The same for a known account: `userId` is the caller of `supabase`. The header of every page waits for it, so it is one round trip: the keys of the
 * roles come with the rows of user_roles.
 */
export async function readUserRoleProfile(supabase: SupabaseClient, userId: string): Promise<UserRoleProfile> {
    const [
        { data: isSuperAdmin },
        { count: staffCount },
        { data: ownedBusinesses },
        { data: roleRows },
        { count: administeredCount },
    ] = await Promise.all([
        supabase.rpc('is_super_admin'),
        // A count, not a single row: a master of several businesses has one card per business (ARCH-02).
        supabase
            .from('staff')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .eq('is_active', true),
        supabase.from('businesses').select('id').eq('owner_id', userId),
        // Two foreign keys lead to roles, so the one to follow is named.
        supabase.from('user_roles').select('biz_id, role:roles!user_roles_role_id_fkey(key)').eq('user_id', userId),
        // RLS (branch_admins_select_own) shows a person their own rows.
        supabase.from('branch_admins').select('branch_id', { count: 'exact', head: true }).eq('user_id', userId),
    ]);

    const roles = (roleRows ?? []) as unknown as Array<{ biz_id: string | null; role: { key: string } | null }>;
    const isSuper = !!isSuperAdmin;
    const hasOwnerBiz = (ownedBusinesses ?? []).length > 0;
    const hasStaffRecord = (staffCount ?? 0) > 0;
    const hasStaffRole = roles.some(({ role }) => role?.key === STAFF_ROLE_KEY);
    const hasStaff = hasStaffRecord || hasStaffRole;
    const hasManagerRoles = hasBusinessDashboardAccess(
        isSuper,
        hasOwnerBiz || roles.some(({ role }) => MANAGER_ROLE_KEYS.has(role?.key ?? '')),
    );

    const businesses: BusinessWithRole[] = [];

    if (!isSuper) {
        (ownedBusinesses ?? []).forEach((b: { id: string }) => {
            if (b?.id) businesses.push({ id: b.id, role: 'owner' });
        });
    }

    if (!isSuper) {
        roles.forEach(({ biz_id: bizId, role }) => {
            if (!bizId || !role || !MANAGER_ROLE_KEYS.has(role.key)) return;
            if (!businesses.some((b) => b.id === bizId)) businesses.push({ id: bizId, role: role.key as ManagerRoleKey });
        });
    }

    return {
        userId,
        isSuperAdmin: isSuper,
        hasOwnerBiz,
        hasManagerRoles,
        hasStaff,
        isClient: true,
        canAdmin: isSuper,
        canDashboard: hasManagerRoles,
        canStaff: hasStaff,
        canAdminister: (administeredCount ?? 0) > 0,
        canCabinet: true,
        businesses,
    };
}
