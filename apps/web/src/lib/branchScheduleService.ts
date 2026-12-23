import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import type { DbTableClient } from '@/lib/supabaseTypes';

export type ScheduleItem = {
  day_of_week: number;
  intervals: Array<{ start: string; end: string }>;
  breaks: Array<{ start: string; end: string }>;
};

export type BranchScheduleBody = {
  schedule: ScheduleItem[];
};

export type BranchScheduleAdminLike = DbTableClient;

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
