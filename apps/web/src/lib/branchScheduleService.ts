import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { validateScheduleDay, type TimeRange } from '@/lib/scheduling/model';
import type { DbRpcClient, DbTableClient } from '@/lib/supabaseTypes';

export type ScheduleItem = {
  day_of_week: number;
  intervals: Array<{ start: string; end: string }>;
  breaks: Array<{ start: string; end: string }>;
};

export type BranchScheduleBody = {
  schedule: ScheduleItem[];
};

export type BranchScheduleAdminLike = DbTableClient;

/** Seven days, each weekday once, with ranges replace_branch_schedule accepts and at least one open day; otherwise null. */
export function parseBranchWeek(value: unknown): ScheduleItem[] | null {
  if (!Array.isArray(value) || value.length !== 7) return null;
  const ranges = (list: TimeRange[]) => list.map(({ start, end }) => ({ start, end }));
  try {
    const week = value.map((day: ScheduleItem) => {
      validateScheduleDay(day);
      return { day_of_week: day.day_of_week, intervals: ranges(day.intervals), breaks: ranges(day.breaks) };
    });
    const days = new Set(week.map((day) => day.day_of_week).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6));
    return days.size === 7 && week.some((day) => day.intervals.length > 0) ? week : null;
  } catch {
    return null;
  }
}

/** The hours sent with a new branch. The branch is saved by now, so a failure is told to the caller and does not undo it. */
export async function saveNewBranchWeek(
  admin: DbRpcClient,
  { bizId, branchId, actorId, week }: { bizId: string; branchId: string; actorId: string; week: ScheduleItem[] },
): Promise<boolean> {
  const { error } = await admin.rpc('replace_branch_schedule', { p_biz: bizId, p_branch: branchId, p_actor: actorId, p_days: week });
  if (error) logError('BranchCreate', 'The hours of a new branch were not saved', { bizId, branchId, error });
  return !error;
}

export type BranchScheduleResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: 'validation' | 'not_found';
      message: string;
      status: number;
    };

async function ensureBranchBelongsToBiz(
  admin: BranchScheduleAdminLike,
  branchId: string,
  bizId: string,
) {
  const { data: branch, error: branchError } = await admin
    .from('branches')
    .select('id, biz_id')
    .eq('id', branchId)
    .eq('biz_id', bizId)
    .maybeSingle();

  if (branchError) {
    return {
      ok: false as const,
      error: 'validation' as const,
      message: reportDatabaseError('BranchSchedule', branchError, DATABASE_FAILURE_MESSAGES.load),
      status: 400,
    };
  }
  if (!branch) {
    return {
      ok: false as const,
      error: 'not_found' as const,
      message: 'Филиал не найден',
      status: 404,
    };
  }

  return { ok: true as const };
}

export async function getBranchSchedule(params: {
  admin: BranchScheduleAdminLike;
  branchId: string;
  bizId: string;
}): Promise<BranchScheduleResult<{ schedule: ScheduleItem[] }>> {
  const ownership = await ensureBranchBelongsToBiz(params.admin, params.branchId, params.bizId);
  if (!ownership.ok) {
    return ownership;
  }

  const { data: schedule, error: scheduleError } = await params.admin
    .from('branch_working_hours')
    .select('day_of_week, intervals, breaks')
    .eq('biz_id', params.bizId)
    .eq('branch_id', params.branchId)
    .order('day_of_week');

  if (scheduleError) {
    return {
      ok: false,
      error: 'validation',
      message: reportDatabaseError('BranchSchedule', scheduleError, DATABASE_FAILURE_MESSAGES.load),
      status: 400,
    };
  }

  return {
    ok: true,
    data: {
      // intervals/breaks are jsonb; replace_branch_schedule writes them in the ScheduleItem shape.
      schedule: (schedule || []) as ScheduleItem[],
    },
  };
}
