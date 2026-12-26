import { isUuid } from '@shared-client/validation';
import { formatInTimeZone } from 'date-fns-tz';

import { logError } from '@/lib/log';
import { branchRowsToWeek, hasWorkingDays, type BranchHoursRow, type WeekPlan } from '@/lib/scheduling/model';
import type { DbQueryClient } from '@/lib/supabaseTypes';
import { getBusinessTimezone } from '@/lib/time';

/**
 * What a new master's card gets together with the name, so that clients can book the master right away: the services and the
 * week of the branch. Before, both were two more screens after the card, and a new salon stopped there (the walk of 26.12.2026).
 */
export type NewCardSetupRequest = {
    /** Services the master does; 'all': every service of the branch. */
    services: string[] | 'all';
    /** The opening hours of the branch become the master's regular week from today. */
    branchHours: boolean;
};

export type NewCardSetup = {
    /** How many services the card got; null when they could not be saved. */
    services_linked: number | null;
    schedule_initialized: boolean;
    /** Working days of the week that was set. */
    schedule_days_created: number;
    schedule_error: 'branch_hours_missing' | 'failed' | null;
};

export type BranchService = { id: string; name_ru: string; name_ky: string | null; name_en: string | null; active: boolean };
/** An active branch as the form of a new master needs it; `week` is null while the branch has no hours. */
export type CardBranch = { id: string; name: string; services: BranchService[]; week: WeekPlan | null };

/** The branches a new master can be added to, with what the card can take from them; null when a read failed. */
export async function readCardBranches(db: DbQueryClient, bizId: string): Promise<CardBranch[] | null> {
    const [branches, services, hours] = await Promise.all([
        db.from('branches').select('id, name').eq('biz_id', bizId).eq('is_active', true).order('name'),
        db.from('services').select('id, branch_id, name_ru, name_ky, name_en, active').eq('biz_id', bizId).order('name_ru'),
        db.from('branch_working_hours').select('branch_id, day_of_week, intervals, breaks').eq('biz_id', bizId),
    ]);
    const error = branches.error ?? services.error ?? hours.error;
    if (error) return failed('Failed to read the branches for a new card', { bizId, error });
    return (branches.data ?? []).map(({ id, name }) => {
        const week = branchRowsToWeek((hours.data ?? []).filter((row) => row.branch_id === id) as unknown as BranchHoursRow[]);
        return {
            id,
            name,
            services: (services.data ?? []).filter((row) => row.branch_id === id)
                .map((row) => ({ id: row.id, name_ru: row.name_ru, name_ky: row.name_ky, name_en: row.name_en, active: Boolean(row.active) })),
            week: hasWorkingDays(week) ? week : null,
        };
    });
}

export const NO_CARD_SETUP: NewCardSetup = { services_linked: 0, schedule_initialized: false, schedule_days_created: 0, schedule_error: null };

const MAX_SERVICES = 1000;

/** `service_ids` (UUIDs) and `schedule: 'branch'` of a creation request, both optional; null when they are something else. */
export function parseCardSetup(body: { service_ids?: unknown; schedule?: unknown }): NewCardSetupRequest | null {
    const ids = body.service_ids ?? [];
    const schedule = body.schedule ?? null;
    if (!Array.isArray(ids) || ids.length > MAX_SERVICES || !ids.every((id) => typeof id === 'string' && isUuid(id))) return null;
    if (schedule !== null && schedule !== 'branch') return null;
    return { services: [...new Set(ids as string[])], branchHours: schedule === 'branch' };
}

/**
 * The card is saved by now: what fails here is told in the answer, and the master stays. The caller has checked that `actorId`
 * manages the business and that the card and the branch are of this business.
 */
export async function setUpNewCard(
    admin: DbQueryClient,
    card: { bizId: string; branchId: string; staffId: string; actorId: string },
    { services, branchHours }: NewCardSetupRequest,
): Promise<NewCardSetup> {
    const [linked, week] = await Promise.all([
        services === 'all' || services.length > 0 ? linkServices(admin, card, services) : 0,
        branchHours ? publishBranchWeek(admin, card) : null,
    ]);
    return {
        ...NO_CARD_SETUP,
        services_linked: linked,
        ...(week === null ? {} : typeof week === 'number'
            ? { schedule_initialized: true, schedule_days_created: week }
            : { schedule_error: week }),
    };
}

/** Only services of the card's branch: an id of another branch or business, or of a service deleted meanwhile, is skipped. */
async function linkServices(
    admin: DbQueryClient,
    { bizId, branchId, staffId }: { bizId: string; branchId: string; staffId: string },
    services: string[] | 'all',
): Promise<number | null> {
    const { data, error } = await admin.from('services').select('id').eq('biz_id', bizId).eq('branch_id', branchId);
    if (error) return failed('Failed to read the services of the branch', { bizId, branchId, error });
    const wanted = services === 'all' ? null : new Set(services);
    const rows = (data ?? []).filter(({ id }) => !wanted || wanted.has(id))
        .map(({ id }) => ({ service_id: id, staff_id: staffId, is_active: true }));
    if (rows.length === 0) return 0;
    const { error: writeError } = await admin.from('service_staff').upsert(rows, { onConflict: 'service_id,staff_id' });
    return writeError ? failed('Failed to save the services of a new card', { bizId, staffId, error: writeError }) : rows.length;
}

/** Working days of the published week, or why there is none. */
async function publishBranchWeek(
    admin: DbQueryClient,
    { bizId, branchId, staffId, actorId }: { bizId: string; branchId: string; staffId: string; actorId: string },
): Promise<number | 'branch_hours_missing' | 'failed'> {
    const [hours, business] = await Promise.all([
        admin.from('branch_working_hours').select('day_of_week, intervals, breaks').eq('biz_id', bizId).eq('branch_id', branchId),
        admin.from('businesses').select('tz').eq('id', bizId).maybeSingle(),
    ]);
    if (hours.error || business.error) {
        failed('Failed to read the hours of the branch', { bizId, branchId, error: hours.error ?? business.error });
        return 'failed';
    }
    const days = branchRowsToWeek((hours.data ?? []) as unknown as BranchHoursRow[]);
    if (!hasWorkingDays(days)) return 'branch_hours_missing';
    const { data, error } = await admin.rpc('publish_staff_schedule', {
        p_staff: staffId, p_biz: bizId, p_actor: actorId, p_expected_revision: 0, p_kind: 'week',
        p_from: formatInTimeZone(new Date(), getBusinessTimezone(business.data?.tz), 'yyyy-MM-dd'), p_branch: branchId, p_days: days,
    });
    if (error || !(data as { ok?: boolean } | null)?.ok) {
        failed('Failed to give a new card the hours of the branch', { bizId, staffId, error: error ?? data });
        return 'failed';
    }
    return Object.values(days).filter((day) => day.intervals.length > 0).length;
}

function failed(message: string, details: Record<string, unknown>): null {
    logError('NewCardSetup', message, details);
    return null;
}
