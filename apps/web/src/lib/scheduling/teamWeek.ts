import { mondayOf, shiftTeamWeek, type TeamDay, type TeamMember, type TeamWeek } from '@shared-client/teamWeek';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { formatInTimeZone } from 'date-fns-tz';

import { explicitSchedulingEnabled } from './config';
import { validDate, winningWeeks, type WeekPlan } from './model';
import { readSchedule } from './server';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { createErrorResponse, createSuccessResponse, featureDisabledResponse, handleApiError } from '@/lib/apiErrorHandler';
import { getBizContextForManagers } from '@/lib/authBiz';
import { dayOffPicksEnabled } from '@/lib/dayOff/dayOffConfig';
import { logError } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';

type Service = ReturnType<typeof getServiceClient>;

/** Masters shown at most; a salon of Osh has a handful. */
const MAX_STAFF = 200;
/** read_staff_schedule calls at a time. */
const PARALLEL = 8;

const hasHours = (days: WeekPlan | null | undefined) => Object.values(days ?? {}).some((day) => Array.isArray(day?.intervals) && day.intervals.length > 0);

/**
 * Masters whose regular schedule has hours: the week in force today or a planned one (the last save wins, 20261231340000). A week
 * without a single hour counts as not set, as the launch checklist counts it.
 */
async function mastersWithSchedule(service: Service, bizId: string, staffIds: string[], today: string): Promise<Set<string>> {
    const set = new Set<string>();
    if (!staffIds.length) return set;
    const { data, error } = await service.from('staff_schedule_versions').select('staff_id,effective_from,revision,days')
        .eq('biz_id', bizId).eq('kind', 'week').in('staff_id', staffIds).limit(5000);
    if (error) throw error;
    const rows = (data ?? []) as unknown as { staff_id: string; effective_from: string; revision: number; days: WeekPlan }[];
    for (const staffId of staffIds) {
        const { current, planned } = winningWeeks(rows.filter((row) => row.staff_id === staffId), today);
        if ((current && hasHours(current.days)) || planned.some((row) => hasHours(row.days))) set.add(staffId);
    }
    return set;
}

/** Which closed days are a picked day off (one read for the team); null when it could not be read: the cells then say «Не работает». */
async function timeOffKinds(service: Service, bizId: string, staffIds: string[], from: string, to: string) {
    if (!dayOffPicksEnabled() || !staffIds.length) return null;
    const { data, error } = await service.from('staff_time_off').select('staff_id,date_from,date_to,kind')
        .eq('biz_id', bizId).in('staff_id', staffIds).is('cancelled_at', null).lte('date_from', to).gte('date_to', from);
    if (error) {
        logError('TeamSchedule', 'Failed to read time-off kinds', { error });
        return null;
    }
    const rows = (data ?? []) as unknown as { staff_id: string; date_from: string; date_to: string; kind: string | null }[];
    return (staffId: string, date: string): 'absence' | 'day_off' => {
        const covering = rows.filter((row) => row.staff_id === staffId && row.date_from <= date && date <= row.date_to);
        return covering.length > 0 && covering.every((row) => row.kind === 'day_off') ? 'day_off' : 'absence';
    };
}

async function inBatches<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
    const results: R[] = [];
    for (let index = 0; index < items.length; index += PARALLEL) {
        results.push(...await Promise.all(items.slice(index, index + PARALLEL).map(run)));
    }
    return results;
}

/**
 * The week of the team (Monday to Sunday of `asked`, business dates): every active master with the seven days as
 * schedule_effective_day resolves them, the same as one master's GET /api/staff/[id]/schedule. Reads only.
 */
export async function readTeamWeek(bizId: string, asked: string | null): Promise<TeamWeek | 'invalid'> {
    const service = getServiceClient();
    const { data: business, error: businessError } = await service.from('businesses').select('tz').eq('id', bizId).single();
    if (businessError) throw businessError;
    const timezone = resolveBusinessTimeZone((business as { tz?: string | null } | null)?.tz);
    const today = formatInTimeZone(new Date(), timezone, 'yyyy-MM-dd');
    if (asked !== null && !validDate(asked)) return 'invalid';
    const from = mondayOf(asked ?? today);
    const to = shiftTeamWeek(from, 6);
    const dates = Array.from({ length: 7 }, (_, index) => shiftTeamWeek(from, index));

    const [staffAnswer, branchAnswer] = await Promise.all([
        service.from('staff').select('id,full_name,branch_id').eq('biz_id', bizId).eq('is_active', true).order('full_name').limit(MAX_STAFF),
        service.from('branches').select('id,name').eq('biz_id', bizId).eq('is_active', true).order('name'),
    ]);
    if (staffAnswer.error) throw staffAnswer.error;
    if (branchAnswer.error) throw branchAnswer.error;
    const staff = (staffAnswer.data ?? []) as unknown as { id: string; full_name: string | null; branch_id: string | null }[];
    const ids = staff.map((row) => row.id);

    const [withSchedule, kindOf, snapshots] = await Promise.all([
        mastersWithSchedule(service, bizId, ids, today),
        timeOffKinds(service, bizId, ids, from, to),
        inBatches(staff, (row) => readSchedule(row.id, bizId, from, to)),
    ]);

    const members: TeamMember[] = staff.map((row, index) => {
        const snapshot = snapshots[index];
        const days = ((snapshot?.days ?? []) as TeamDay[]).map((day) => day.source === 'absence' && kindOf ? { ...day, time_off_kind: kindOf(row.id, day.date) } : day);
        return {
            id: row.id,
            name: row.full_name ?? '',
            branchId: row.branch_id,
            revision: Number(snapshot?.revision) || 0,
            // A master still on the old rules has a schedule too, only not a regular week of the new model.
            scheduleSet: withSchedule.has(row.id) || days.some((day) => day.source === 'legacy'),
            days,
        };
    });
    return {
        today, timezone, from, to, dates,
        branches: ((branchAnswer.data ?? []) as unknown as { id: string; name: string | null }[]).map((branch) => ({ id: branch.id, name: branch.name ?? '' })),
        staff: members,
        daysOffSettings: dayOffPicksEnabled(),
    };
}

/** GET /api/dashboard/schedule/week?from=YYYY-MM-DD: the website's «График» and the app's, the owner's cookie or Bearer token. */
export async function teamWeekHttp(request: Request) {
    if (!explicitSchedulingEnabled()) return featureDisabledResponse(serverStaffRu['server.staff.schedulingDisabled']);
    try {
        const context = await getBizContextForManagers();
        const week = await readTeamWeek(context.bizId, new URL(request.url).searchParams.get('from'));
        if (week === 'invalid') return createErrorResponse('validation', serverCommonRu['server.common.validationError'], undefined, 400);
        return createSuccessResponse(week);
    } catch (error) {
        return handleApiError(error, 'TeamSchedule', serverCommonRu['server.common.loadFailed']);
    }
}
