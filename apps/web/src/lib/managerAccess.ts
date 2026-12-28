import type { ManagerAccess } from './bizContextResolver';

/**
 * Who may change the business itself: its settings, its sections, how it looks. The owner or a co-owner, and a platform admin for support.
 *
 * getBizContextForManagers() has already found out by what right the cabinet is open, so nobody asks the database again: twelve places used to,
 * two questions each, one after another with everything else (B-102). What belongs to the owner alone is `access === 'owner'`.
 */
export const canEditBusiness = ({ access }: { access: ManagerAccess }): boolean => access === 'owner' || access === 'super_admin';

type BranchManager = {
    supabase: { rpc: (name: 'is_super_admin') => PromiseLike<{ data: boolean | null }> };
    userId: string;
    business: { owner_id: string | null } | null;
    access: ManagerAccess;
};

/** Who adds a branch: the owner whose name is on the business and a platform admin, not a co-owner (POST /api/branches/create asks the same). */
export async function canAddBranches({ supabase, userId, business, access }: BranchManager): Promise<boolean> {
    if (access === 'super_admin' || business?.owner_id === userId) return true;
    return (await supabase.rpc('is_super_admin')).data === true;
}
