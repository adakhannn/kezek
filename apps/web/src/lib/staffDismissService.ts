import type { SupabaseClient } from '@supabase/supabase-js';

import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import { checkResourceBelongsToBiz } from '@/lib/dbHelpers';
import { checkStaffRemoval, type StaffRemovalActor, type StaffRemovalFailure } from '@/lib/staffRemovalPolicy';

type StaffDismissInput = {
    admin: SupabaseClient;
    bizId: string;
    actor: StaffRemovalActor;
    staffId: string;
};

type StaffDismissFailure = {
    ok: false;
    status: 400 | 404 | 409 | 500;
    error: 'validation' | 'not_found' | 'conflict' | 'internal';
    message: string;
} | StaffRemovalFailure;

type StaffDismissSuccess = {
    ok: true;
};

type StaffDismissResult = StaffDismissFailure | StaffDismissSuccess;

type StaffDismissRecord = {
    id: string;
    biz_id: string;
    user_id: string | null;
    is_active: boolean;
    full_name: string;
};

/**
 * «Уволить». The rights of an administrator go together with the card, and only the owner may take them
 * (checkStaffRemoval). The owner role and businesses.owner_id are never touched: an owner may dismiss their own
 * master card and stays the owner. The trigger staff_rights_follow_card (20261231270000) takes branch_admins and
 * the roles with the card, whatever closes it: the card form and the deletion do the same as this command. The
 * roles are still removed here by name, so that a failure is told before the card changes.
 */
export async function runStaffDismiss({
    admin,
    bizId,
    actor,
    staffId,
}: StaffDismissInput): Promise<StaffDismissResult> {
    const staffCheck = await checkResourceBelongsToBiz<StaffDismissRecord>(
        admin,
        'staff',
        staffId,
        bizId,
        'id, biz_id, user_id, is_active, full_name',
    );

    if (staffCheck.error || !staffCheck.data) {
        return {
            ok: false,
            status: 404,
            error: 'not_found',
            message: 'Сотрудник не найден',
        };
    }

    const userId = staffCheck.data.user_id;
    const removal = await checkStaffRemoval({ admin, bizId, actor, targetUserId: userId });
    if (!removal.ok) return removal;

    const nowIso = new Date().toISOString();
    const { count, error: bookingsError } = await admin
        .from('bookings')
        .select('id', { count: 'exact', head: true })
        .eq('biz_id', bizId)
        .eq('staff_id', staffId)
        .neq('status', 'cancelled')
        .gt('start_at', nowIso);

    if (bookingsError) {
        return {
            ok: false,
            status: 400,
            error: 'validation',
            message: reportDatabaseError('StaffDismiss', bookingsError, DATABASE_FAILURE_MESSAGES.load),
        };
    }

    if ((count ?? 0) > 0) {
        return {
            ok: false,
            status: 409,
            error: 'conflict',
            message: 'У сотрудника есть будущие записи. Отмените их и повторите.',
        };
    }

    // Before the card: if this fails, nothing has changed and the owner repeats the dismissal.
    if (userId && !removal.targetIsOwner) {
        // The business-wide role admin was retired (20261231510000, audit A11): once its row is gone there is nothing to take.
        const taken = await removeRoles(admin, userId, bizId, ['admin'], { retired: true });
        if (!taken.ok) return taken;
    }

    const { error: deactivateError } = await admin
        .from('staff')
        .update({ is_active: false })
        .eq('id', staffId)
        .eq('biz_id', bizId);

    if (deactivateError) {
        return {
            ok: false,
            status: 400,
            error: 'validation',
            message: reportDatabaseError('StaffDismiss', deactivateError, DATABASE_FAILURE_MESSAGES.save),
        };
    }

    if (userId) {
        const removed = await removeRoles(admin, userId, bizId, ['staff']);
        if (!removed.ok) return removed;
        if (!removal.targetIsOwner) await ensureClientRole(admin, userId, bizId);
    }

    return { ok: true };
}

/**
 * Named roles only: a role this command does not know about, the owner's first of all, stays. A missing role row is a
 * failure, except for a retired role (`retired`), whose row the database no longer has.
 */
async function removeRoles(
    admin: SupabaseClient,
    userId: string,
    bizId: string,
    keys: Array<'admin' | 'staff'>,
    { retired = false }: { retired?: boolean } = {},
): Promise<StaffDismissResult> {
    const { data: roles, error: rolesError } = await admin.from('roles').select('id').in('key', keys);
    if (!rolesError && roles && roles.length === 0 && retired) return { ok: true };
    if (rolesError || !roles || roles.length !== keys.length) {
        return {
            ok: false,
            status: 500,
            error: 'internal',
            message: rolesError
                ? reportDatabaseError('StaffDismiss', rolesError, DATABASE_FAILURE_MESSAGES.load)
                : DATABASE_FAILURE_MESSAGES.load,
        };
    }

    const { error } = await admin
        .from('user_roles')
        .delete()
        .eq('user_id', userId)
        .eq('biz_id', bizId)
        .in('role_id', roles.map((role: { id: string }) => role.id));
    if (error) {
        return {
            ok: false,
            status: 400,
            error: 'validation',
            message: reportDatabaseError('StaffDismiss', error, DATABASE_FAILURE_MESSAGES.delete),
        };
    }
    return { ok: true };
}

/** The person stays a client of the business, as before; the dismissal is complete without it. */
async function ensureClientRole(admin: SupabaseClient, userId: string, bizId: string): Promise<void> {
    const { data: role } = await admin.from('roles').select('id').eq('key', 'client').maybeSingle();
    if (!role?.id) return;
    await admin.from('user_roles').upsert(
        { user_id: userId, biz_id: bizId, role_id: role.id },
        { onConflict: 'user_id,role_id,biz_key' },
    );
}
