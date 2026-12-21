import type { SupabaseClient } from '@supabase/supabase-js';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { checkCurrentUserIsSuperAdmin, type SuperAdminRoleClient } from '@/lib/adminAccess';
import { loadBusinessMemberRoleKeys } from '@/lib/businessMemberRolePolicy';
import { logError } from '@/lib/log';

/**
 * Who may dismiss, switch off or delete a staff card whose person also holds rights over the business
 * (owner, admin or a branch in branch_admins): only the owner and the platform admin. Without it a holder of
 * the admin role took an administrator's rights by dismissing the card, past canChangeBusinessMember.
 * A direct database request is held by the same rule in the trigger staff_removal_guard (20261231270000).
 */
export type StaffRemovalActor = {
    userId: string;
    /** The caller's own session: is_super_admin() answers about auth.uid(). */
    supabase: SuperAdminRoleClient;
};

export type StaffRemovalFailure = {
    ok: false;
    status: 403 | 503;
    error: 'forbidden' | 'service_unavailable';
    message: string;
    details?: undefined;
};

export type StaffRemovalDecision = { ok: true; targetIsOwner: boolean } | StaffRemovalFailure;

// Only an owner by the role is protected here: the business-wide role admin was retired (20261231510000, audit A11).
const PROTECTED_ROLES = ['owner'];

const unavailable = (): StaffRemovalFailure => ({
    ok: false, status: 503, error: 'service_unavailable', message: serverStaffRu['server.staff.accessCheckUnavailable'],
});

export async function checkStaffRemoval({ admin, bizId, actor, targetUserId }: {
    admin: SupabaseClient;
    bizId: string;
    actor: StaffRemovalActor;
    targetUserId: string | null;
}): Promise<StaffRemovalDecision> {
    if (!targetUserId) return { ok: true, targetIsOwner: false };

    const [business, targetRoles, branches] = await Promise.all([
        admin.from('businesses').select('owner_id').eq('id', bizId).maybeSingle(),
        loadBusinessMemberRoleKeys(admin, bizId, targetUserId),
        admin.from('branch_admins').select('branch_id, branches!inner(biz_id)').eq('user_id', targetUserId).eq('branches.biz_id', bizId).limit(1),
    ]);
    if (business.error || !business.data || !targetRoles.ok || branches.error) {
        logError('StaffRemovalPolicy', 'Could not read the rights of the staff member', { bizId, business: business.error, branches: branches.error });
        return unavailable();
    }

    const ownerId = (business.data as { owner_id: string | null }).owner_id;
    const targetIsOwner = ownerId === targetUserId || targetRoles.keys.includes('owner');
    const holdsRights = targetIsOwner || targetRoles.keys.some((key) => PROTECTED_ROLES.includes(key)) || (branches.data ?? []).length > 0;
    if (!holdsRights || ownerId === actor.userId) return { ok: true, targetIsOwner };

    const actorRoles = await loadBusinessMemberRoleKeys(admin, bizId, actor.userId);
    if (actorRoles.ok && actorRoles.keys.includes('owner')) return { ok: true, targetIsOwner };
    const platform = await checkCurrentUserIsSuperAdmin(actor.supabase, actor.userId);
    if (platform.isSuperAdmin) return { ok: true, targetIsOwner };
    if (!actorRoles.ok || platform.error) return unavailable();
    return { ok: false, status: 403, error: 'forbidden', message: serverStaffRu['server.staff.removalOwnerOnly'] };
}
