import { NextResponse } from 'next/server';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getBizContextForManagers } from '@/lib/authBiz';
import {
  getBranchSchedule,
  saveBranchSchedule,
  type BranchScheduleBody,
} from '@/lib/branchScheduleService';
import { getRouteParamUuid } from '@/lib/routeParams';
import { explicitSchedulingEnabled } from '@/lib/scheduling/config';
import { blockingFromError, bookingConflictResponse } from '@/lib/scheduling/conflictBookings';
import { getServiceClient } from '@/lib/supabaseService';

export async function runGetBranchScheduleHttp(
  _req: Request,
  context: unknown,
): Promise<NextResponse> {
  const branchId = await getRouteParamUuid(context, 'id');
  const { bizId } = await getBizContextForManagers();

  const result = await getBranchSchedule({
    admin: getServiceClient(),
    branchId,
    bizId,
  });

  if (!result.ok) {
    return createErrorResponse(result.error, result.message, undefined, result.status);
  }

  return createSuccessResponse(result.data);
}

export async function runSaveBranchScheduleHttp(
  req: Request,
  context: unknown,
): Promise<NextResponse> {
  const branchId = await getRouteParamUuid(context, 'id');
  const { bizId, userId } = await getBizContextForManagers();
  const body = (await req.json()) as BranchScheduleBody;

  if (explicitSchedulingEnabled()) {
    const { error } = await getServiceClient().rpc('replace_branch_schedule', {
      p_biz: bizId, p_branch: branchId, p_actor: userId, p_days: body.schedule,
    });
    if (error?.message.includes('SCHEDULE_BOOKING_CONFLICT')) {
      return bookingConflictResponse('validation', 'Новые часы конфликтуют с записями клиентов. Изменение не применено.',
        { actorId: userId, bizId, blocking: blockingFromError(error) });
    }
    if (error?.message.includes('SCHEDULE_INVALID_BRANCH')) {
      return createErrorResponse('not_found', serverBookingRu['server.booking.planBranchInvalid'], undefined, 404);
    }
    if (error) return createErrorResponse('validation', 'Не удалось сохранить график. Проверьте все семь дней, интервалы и перерывы.', undefined, 400);
    return createSuccessResponse();
  }

  const result = await saveBranchSchedule({
    admin: getServiceClient(),
    branchId,
    bizId,
    body,
  });

  if (!result.ok) {
    return createErrorResponse(result.error, result.message, undefined, result.status);
  }

  return createSuccessResponse();
}
