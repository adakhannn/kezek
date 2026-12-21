import type { SupabaseClient } from '@supabase/supabase-js';

// The business-wide role admin was retired (20261231510000, audit A11) and manager before it: only an owner by the role manages.
// ManagerRoleKey keeps 'admin' for the shape the app reads (role of a business) until the app stops expecting it.
export const MANAGER_ROLE_KEYS = new Set(['owner']);
const STAFF_ROLE_KEY = 'staff';

export type ManagerRoleKey = 'owner' | 'admin';

export type BusinessWithRole = { id: string; role: ManagerRoleKey };

export function hasBusinessDashboardAccess(isSuperAdmin: boolean, hasBusinessAssociation: boolean): boolean {
    return !isSuperAdmin && hasBusinessAssociation;
}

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

export async function getUserRoleProfile(
    supabase: SupabaseClient,
): Promise<UserRoleProfile | null> {
    const {
        data: { user },
    } = await supabase.auth.getUser();
    if (!user?.id) return null;

    const userId = user.id;

    const [
        { data: isSuperAdmin },
        { data: roleKeys },
        { count: ownedCount },
        { count: staffCount },
        { data: ownedBusinesses },
        { data: userRolesRows },
        { count: administeredCount },
    ] = await Promise.all([
        supabase.rpc('is_super_admin'),
        supabase.rpc('my_role_keys'),
        supabase.from('businesses').select('id', { count: 'exact', head: true }).eq('owner_id', userId),
        // A count, not a single row: a master of several businesses has one card per business (ARCH-02).
        supabase
            .from('staff')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .eq('is_active', true),
        supabase.from('businesses').select('id').eq('owner_id', userId),
        supabase.from('user_roles').select('biz_id, role_id').eq('user_id', userId).not('biz_id', 'is', null),
        // RLS (branch_admins_select_own) shows a person their own rows.
        supabase.from('branch_admins').select('branch_id', { count: 'exact', head: true }).eq('user_id', userId),
    ]);

    const keys = Array.isArray(roleKeys) ? (roleKeys as string[]) : [];
    const isSuper = !!isSuperAdmin;
    const hasOwnerBiz = (ownedCount ?? 0) > 0;
    const hasStaffRecord = (staffCount ?? 0) > 0;
    const hasStaffRole = keys.includes(STAFF_ROLE_KEY);
    const hasStaff = hasStaffRecord || hasStaffRole;
    const hasManagerRoles = hasBusinessDashboardAccess(
        isSuper,
        hasOwnerBiz || keys.some((k) => MANAGER_ROLE_KEYS.has(k)),
    );

    const businesses: BusinessWithRole[] = [];

    if (!isSuper) {
        (ownedBusinesses ?? []).forEach((b: { id: string }) => {
            if (b?.id) businesses.push({ id: b.id, role: 'owner' });
        });
    }

    if (!isSuper && userRolesRows?.length) {
        const roleIds = [...new Set((userRolesRows as { role_id: string }[]).map((r) => r.role_id))];
        const { data: roles } = await supabase.from('roles').select('id, key').in('id', roleIds);
        const roleIdToKey = new Map(
            (roles ?? []).map((r: { id: string; key: string }) => [r.id, r.key]),
        );
        (userRolesRows as { biz_id: string; role_id: string }[]).forEach((r) => {
            if (!r.biz_id) return;
            const key = roleIdToKey.get(r.role_id);
            if (!key || !MANAGER_ROLE_KEYS.has(key)) return;
            const role = key as ManagerRoleKey;
            if (!businesses.some((b) => b.id === r.biz_id)) {
                businesses.push({ id: r.biz_id, role });
            }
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
