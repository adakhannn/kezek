import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import { staffLimitFailure, type StaffLimitFailure } from '@/lib/billing/billingErrors';
import { logError, logWarn } from '@/lib/log';
import { NO_CARD_SETUP, setUpNewCard, type NewCardSetup } from '@/lib/newCardSetup';
import type { DbClient } from '@/lib/supabaseTypes';
import { todayDateString } from '@/lib/time';

/**
 * «Я тоже работаю мастером» (salon onboarding): the owner of a small salon who sees clients too gets
 * a staff card linked to their own account in one tap.
 *
 * Roles: the card is written with the service client (staff_guard_client_write refuses user_id from a
 * client session). The staff_ensure_staff_role trigger (20261119090000) then adds the 'staff' role with
 * ON CONFLICT DO NOTHING and never removes a role, so the owner keeps 'owner'; user_roles allows one
 * row per (user, role, business), so owner and staff coexist. guard_user_lifecycle_assignment only
 * refuses suspended or deleting accounts (the owner is signed in), and the one-super-admin rule
 * concerns platform roles only. Nothing here writes user_roles.
 *
 * Idempotent: an active card is returned as is, an inactive one is reactivated, and a concurrent
 * insert (staff_user_business_unique) is read back.
 */

export type SelfStaffCardResult =
    | { ok: true; data: { staff_id: string; status: 'created' | 'reactivated' | 'already_active' } & NewCardSetup }
    | { ok: false; status: 400 | 403 | 500; error: 'validation' | 'forbidden' | 'internal'; message: string; details?: undefined }
    | StaffLimitFailure;

type Business = { id: string; owner_id: string | null } | null;

const failed = (): SelfStaffCardResult => ({ ok: false, status: 500, error: 'internal', message: serverStaffRu['server.staff.selfStaffFailed'] });

export async function runSelfStaffCard({
    admin,
    bizId,
    userId,
    business,
    branchId,
    setUp = false,
}: {
    admin: Pick<DbClient, 'from' | 'auth' | 'rpc'>;
    bizId: string;
    userId: string;
    business: Business;
    /** The branch of a new card; the first active branch when absent. */
    branchId?: string | null;
    /** A new card does every service of the branch in the hours of the branch. An older app does not say so to the owner, so it does not ask for it. */
    setUp?: boolean;
}): Promise<SelfStaffCardResult> {
    if (!business || business.owner_id !== userId) {
        return { ok: false, status: 403, error: 'forbidden', message: serverStaffRu['server.staff.selfStaffOwnerOnly'] };
    }

    const existing = await readOwnCard(admin, bizId, userId);
    if (existing === 'error') return failed();
    if (existing?.is_active) {
        return { ok: true, data: { staff_id: existing.id, status: 'already_active', ...NO_CARD_SETUP } };
    }
    if (existing) {
        const { error } = await admin.from('staff').update({ is_active: true }).eq('id', existing.id).eq('biz_id', bizId);
        if (error) {
            return staffLimitFailure(error)
                ?? { ok: false, status: 400, error: 'validation', message: reportDatabaseError('SelfStaffCard', error, DATABASE_FAILURE_MESSAGES.save) };
        }
        // Its former services and week are still there.
        return { ok: true, data: { staff_id: existing.id, status: 'reactivated', ...NO_CARD_SETUP } };
    }

    const branch = await pickBranch(admin, bizId, branchId);
    if (branch === 'error') return failed();
    if (!branch) {
        return { ok: false, status: 400, error: 'validation', message: serverStaffRu['server.staff.selfStaffNoBranch'] };
    }

    const person = await readPerson(admin, userId);
    const { data: inserted, error: insertError } = await admin
        .from('staff')
        .insert({
            biz_id: bizId,
            branch_id: branch,
            full_name: person.name,
            phone: person.phone,
            email: person.email,
            is_active: true,
            user_id: userId,
        })
        .select('id')
        .single();

    if (insertError || !inserted) {
        // 23505: a concurrent tap created the card first.
        if ((insertError as { code?: string } | null)?.code === '23505') {
            const again = await readOwnCard(admin, bizId, userId);
            if (again && again !== 'error') return { ok: true, data: { staff_id: again.id, status: 'already_active', ...NO_CARD_SETUP } };
        }
        return insertError
            ? staffLimitFailure(insertError)
                ?? { ok: false, status: 400, error: 'validation', message: reportDatabaseError('SelfStaffCard', insertError, DATABASE_FAILURE_MESSAGES.save) }
            : failed();
    }
    const staffId = (inserted as { id: string }).id;

    const { error: assignmentError } = await admin.from('staff_branch_assignments').insert({
        biz_id: bizId,
        staff_id: staffId,
        branch_id: branch,
        valid_from: todayDateString(),
    });
    if (assignmentError) {
        logWarn('SelfStaffCard', 'Failed to create the initial branch assignment', { message: assignmentError.message });
    }

    const setup = setUp
        ? await setUpNewCard(admin, { bizId, branchId: branch, staffId, actorId: userId }, { services: 'all', branchHours: true })
        : NO_CARD_SETUP;
    return { ok: true, data: { staff_id: staffId, status: 'created', ...setup } };
}

async function readOwnCard(admin: Pick<DbClient, 'from'>, bizId: string, userId: string) {
    const { data, error } = await admin
        .from('staff')
        .select('id, is_active')
        .eq('biz_id', bizId)
        .eq('user_id', userId)
        .maybeSingle();
    if (error) {
        logError('SelfStaffCard', 'Failed to read the own staff card', { bizId, error });
        return 'error' as const;
    }
    return (data as { id: string; is_active: boolean | null } | null) ?? null;
}

async function pickBranch(admin: Pick<DbClient, 'from'>, bizId: string, branchId?: string | null) {
    let query = admin.from('branches').select('id').eq('biz_id', bizId).eq('is_active', true);
    if (branchId) query = query.eq('id', branchId);
    const { data, error } = await query.order('created_at', { ascending: true }).limit(1);
    if (error) {
        logError('SelfStaffCard', 'Failed to read branches', { bizId, error });
        return 'error' as const;
    }
    return ((data ?? []) as { id: string }[])[0]?.id ?? null;
}

/** The name and contacts of the card: the profile first, then the account. */
async function readPerson(admin: Pick<DbClient, 'from' | 'auth'>, userId: string) {
    const [{ data: profile }, account] = await Promise.all([
        admin.from('profiles').select('full_name, phone').eq('id', userId).maybeSingle(),
        admin.auth.admin.getUserById(userId).catch(() => ({ data: { user: null } })),
    ]);
    const user = account?.data?.user ?? null;
    const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
    const p = profile as { full_name: string | null; phone: string | null } | null;
    const name = [p?.full_name, meta.full_name, meta.fullName, user?.phone ? `+${user.phone.replace(/^\+/, '')}` : null, user?.email]
        .map((value) => (typeof value === 'string' ? value.trim() : ''))
        .find(Boolean) ?? 'Kelchi';
    return {
        name,
        phone: p?.phone ?? (user?.phone ? `+${user.phone.replace(/^\+/, '')}` : null),
        email: user?.email ?? null,
    };
}
