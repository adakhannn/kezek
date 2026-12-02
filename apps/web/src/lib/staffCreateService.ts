import { isE164 } from '@shared-client/validation';
import type { SupabaseClient } from '@supabase/supabase-js';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { contactPhoneDigits, findAccountIdByConfirmedContact } from '@/lib/accountContactLookup';
import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import { staffLimitFailure, type StaffLimitFailure } from '@/lib/billing/billingErrors';
import { logDebug, logError, logWarn } from '@/lib/log';
import { explicitSchedulingEnabled } from '@/lib/scheduling/config';
import { notifyNewStaffInvitation } from '@/lib/staffInvitationNotification';
import { createPendingStaffInvitation, findPendingStaffInvitation } from '@/lib/staffInvitationService';
import { initializeStaffSchedule } from '@/lib/staffSchedule';
import { todayDateString } from '@/lib/time';

type StaffCreateInput = {
    supabase: SupabaseClient;
    admin: SupabaseClient;
    userId: string;
    bizId: string;
    body: {
        full_name: string;
        email?: string | null;
        phone?: string | null;
        branch_id: string;
        is_active: boolean;
    };
};

type StaffCreateFailure = {
    ok: false;
    status: 400 | 403 | 500;
    error: 'validation' | 'forbidden' | 'internal';
    message: string;
    details?: undefined;
} | StaffLimitFailure;

type StaffCreateSuccess = {
    ok: true;
    data: {
        id: string;
        schedule_initialized: boolean;
        schedule_days_created: number;
        schedule_error: string | null;
    };
};

type StaffCreateResult = StaffCreateFailure | StaffCreateSuccess;

export async function runStaffCreate({
    supabase,
    admin,
    userId,
    bizId,
    body,
}: StaffCreateInput): Promise<StaffCreateResult> {
    const hasAccess = await checkManagerRoleAccess({ supabase, userId, bizId });
    if (!hasAccess) {
        return {
            ok: false,
            status: 403,
            error: 'forbidden',
            message: 'Доступ запрещен',
        };
    }

    const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
    if (!fullName || !body.branch_id) {
        return {
            ok: false,
            status: 400,
            error: 'validation',
            message: 'Имя и филиал обязательны',
        };
    }
    if (fullName.length > 100) {
        return { ok: false, status: 400, error: 'validation', message: serverStaffRu['server.staff.staffNameTooLong'] };
    }
    // A master without a Kezek account (salon onboarding): the phone is optional, typed with spaces or
    // dashes, and stored as E.164 so a later invitation by phone finds the account.
    const phone = normalizeStaffPhone(body.phone);
    if (phone === false) {
        return { ok: false, status: 400, error: 'validation', message: serverStaffRu['server.staff.staffPhoneInvalid'] };
    }
    const email = typeof body.email === 'string' && body.email.trim() ? body.email.trim() : null;

    // The card is never linked to an account here (API-06): a client session cannot set user_id
    // (staff_guard_client_write), and the account that confirmed this contact only gets an invitation.
    const { data, error } = await supabase
        .from('staff')
        .insert({
            biz_id: bizId,
            branch_id: body.branch_id,
            full_name: fullName,
            email,
            phone,
            is_active: !!body.is_active,
            user_id: null,
        })
        .select('id')
        .single();

    if (error) {
        // An active card over the plan's master limit (staff trigger, tariffs).
        const limit = staffLimitFailure(error);
        if (limit) return limit;
        return {
            ok: false,
            status: 400,
            error: 'validation',
            message: reportDatabaseError('StaffCreate', error, DATABASE_FAILURE_MESSAGES.save),
        };
    }

    const staffId = data?.id as string | undefined;
    await createInitialBranchAssignment({
        admin,
        bizId,
        branchId: body.branch_id,
        staffId,
    });

    if (staffId) {
        await inviteAccountByContact({
            admin,
            bizId,
            staffId,
            branchId: body.branch_id,
            invitedBy: userId,
            email,
            phone,
        });
    }

    const scheduleResult = explicitSchedulingEnabled() ? { success: false, daysCreated: 0, error: undefined } : await initializeSchedule({
        admin,
        bizId,
        branchId: body.branch_id,
        staffId,
    });

    if (!staffId) {
        return {
            ok: false,
            status: 500,
            error: 'internal',
            message: 'Не удалось получить id сотрудника',
        };
    }

    return {
        ok: true,
        data: {
            id: staffId,
            schedule_initialized: scheduleResult.success,
            schedule_days_created: scheduleResult.daysCreated,
            schedule_error: scheduleResult.error || null,
        },
    };
}

/**
 * null: no phone; false: not a phone number; else the E.164 form. A local Kyrgyz number
 * (0555 123 456) becomes +996555123456, as in the account lookup (contactPhoneDigits).
 */
export function normalizeStaffPhone(value: unknown): string | null | false {
    if (typeof value !== 'string' || !value.trim()) return null;
    if (!/^\+?[\d\s()-]+$/.test(value.trim())) return false;
    const digits = contactPhoneDigits(value);
    const e164 = digits ? `+${digits}` : '';
    return e164 && isE164(e164) ? e164 : false;
}

async function checkManagerRoleAccess({
    supabase,
    userId,
    bizId,
}: {
    supabase: SupabaseClient;
    userId: string;
    bizId: string;
}) {
    const { data: roles } = await supabase
        .from('user_roles')
        .select('roles!user_roles_role_id_fkey!inner(key)') // two FKs user_roles->roles exist (baseline); unhinted embeds fail with PGRST201
        .eq('user_id', userId)
        .eq('biz_id', bizId);

    const rolesArray = roles ?? [];
    return rolesArray.some((roleRow: unknown) => {
        if (!roleRow || typeof roleRow !== 'object' || !('roles' in roleRow)) return false;
        const role = roleRow.roles;
        if (!role || typeof role !== 'object' || !('key' in role)) return false;
        return typeof role.key === 'string' && ['owner', 'admin', 'manager'].includes(role.key);
    });
}

/**
 * Invites the one account that confirmed this e-mail or phone (ARCH-03) to the new card (API-06).
 * Silent by design: the response is the same whether an account exists or not, and a failed lookup or
 * insert only leaves the card without an invitation. An account that already has a card or a pending
 * invitation in this business is not invited again. A new invitation is announced to the account.
 */
async function inviteAccountByContact({
    admin,
    bizId,
    staffId,
    branchId,
    invitedBy,
    email,
    phone,
}: {
    admin: SupabaseClient;
    bizId: string;
    staffId: string;
    branchId: string;
    invitedBy: string;
    email?: string | null;
    phone?: string | null;
}): Promise<void> {
    if (!email && !phone) {
        return;
    }

    try {
        const accountId = await findAccountIdByConfirmedContact(admin, { email, phone });
        if (!accountId) return;

        const { data: ownCard, error: cardError } = await admin
            .from('staff')
            .select('id')
            .eq('biz_id', bizId)
            .eq('user_id', accountId)
            .limit(1)
            .maybeSingle();
        if (cardError || ownCard) return;

        const pending = await findPendingStaffInvitation(admin, bizId, accountId);
        if (!pending.ok || pending.invitation) return;

        const created = await createPendingStaffInvitation(admin, { bizId, staffId, userId: accountId, invitedBy });
        if (!created.ok) {
            logWarn('StaffCreateService', 'Failed to create a staff invitation');
            return;
        }
        // A concurrent request that invited this person first keeps its own (already announced) one.
        if (created.invitation.staff_id === staffId) {
            await notifyNewStaffInvitation(admin, { bizId, branchId, invitedUserId: accountId });
        }
    } catch (error) {
        logWarn('StaffCreate', 'Account lookup by contact failed', error);
    }
}

async function createInitialBranchAssignment({
    admin,
    bizId,
    branchId,
    staffId,
}: {
    admin: SupabaseClient;
    bizId: string;
    branchId: string;
    staffId: string | undefined;
}) {
    try {
        const todayISO = todayDateString();
        const { error } = await admin.from('staff_branch_assignments').insert({
            biz_id: bizId,
            staff_id: staffId,
            branch_id: branchId,
            valid_from: todayISO,
        });
        if (error) {
            logWarn('StaffCreateService', 'Failed to create initial staff_branch_assignments row', {
                message: error.message,
            });
        }
    } catch (error) {
        logWarn('StaffCreateService', 'Unexpected error while creating staff_branch_assignments row', error);
    }
}

async function initializeSchedule({
    admin,
    bizId,
    branchId,
    staffId,
}: {
    admin: SupabaseClient;
    bizId: string;
    branchId: string;
    staffId: string | undefined;
}) {
    let scheduleResult: Awaited<ReturnType<typeof initializeStaffSchedule>> = {
        success: false,
        daysCreated: 0,
    };

    if (!staffId) {
        logWarn('StaffCreateService', 'No staff ID returned, cannot initialize schedule');
        return scheduleResult;
    }

    logDebug('StaffCreateService', 'Initializing schedule for new staff', {
        staffId,
        branchId,
    });

    try {
        scheduleResult = await initializeStaffSchedule(admin, bizId, staffId, branchId);
        logDebug('StaffCreateService', 'Schedule initialization completed', {
            staffId,
            result: scheduleResult,
        });
    } catch (scheduleError) {
        const errorMessage =
            scheduleError instanceof Error ? scheduleError.message : String(scheduleError);
        logError('StaffCreateService', 'Schedule initialization failed', {
            staffId,
            error: errorMessage,
        });
        scheduleResult = {
            success: false,
            daysCreated: 0,
            error: 'schedule_init_failed',
        };
    }

    return scheduleResult;
}
