import { isUuid } from '@shared-client/validation';
import type { NextResponse } from 'next/server';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse, createSuccessResponse, reportDatabaseError } from '@/lib/apiErrorHandler';
import { cancelReasonResponse, cancelReasonSchema } from '@/lib/bookingCancelReason';
import { readOpenCancelRequests, runCancelRequestAction, type CancelRequestAction } from '@/lib/bookingCancelRequestService';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';
import { scheduleQueueNotification } from '@/lib/walkInQueue/queueNotifyNow';

const invalid = () => createErrorResponse('validation', serverCommonRu['server.common.validationError'], undefined, 400);

/** The step a body asks for, or the answer to a body that asks for none. */
function parseStep(body: unknown): CancelRequestAction | NextResponse {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid();
    const { action, request_id: requestId, ...rest } = body as Record<string, unknown>;
    const decision = action === 'accept' || action === 'decline';
    if (decision ? typeof requestId !== 'string' || !isUuid(requestId) : requestId !== undefined) return invalid();
    if (action === 'request' || action === 'accept') {
        if (rest.reason_code === undefined) return cancelReasonResponse('required');
        const reason = cancelReasonSchema.safeParse(rest);
        if (!reason.success) return cancelReasonResponse('invalid');
        return action === 'request' ? { action, reason: reason.data } : { action, requestId: requestId as string, reason: reason.data };
    }
    if (Object.keys(rest).length > 0) return invalid();
    if (action === 'withdraw') return { action };
    return action === 'decline' ? { action, requestId: requestId as string } : invalid();
}

/**
 * POST /api/bookings/[id]/cancel-request: the master's request, its withdrawal and the manager's decision, for the
 * site's cookie and the app's Bearer token. The database checks who may take the step.
 */
export async function runCancelRequestHttp(req: Request, context: unknown): Promise<NextResponse> {
    const bookingId = await getRouteParamUuid(context, 'id');
    const auth = await resolveRequestAuthContext(req, 'BookingCancelRequest');
    if (auth instanceof Response) return auth as NextResponse;
    const step = parseStep(await req.json().catch(() => null));
    if (step instanceof Response) return step;
    try {
        const result = await runCancelRequestAction(getServiceClient(), bookingId, auth.user.id, step);
        if (!result.ok) return createErrorResponse(result.error, result.message, undefined, result.status);
        // The managers (a request) or the master (a refusal) hear at once; what is not sent now the cron sends.
        scheduleQueueNotification(result.eventId);
        return createSuccessResponse(undefined, { already: result.already });
    } catch (error) {
        return createErrorResponse('internal', reportDatabaseError('BookingCancelRequest', error, serverCommonRu['server.common.saveFailed']), undefined, 500);
    }
}

/** GET /api/bookings/cancel-requests?biz_id=…: the open requests the caller may see, the soonest visit first. */
export async function runCancelRequestListHttp(req: Request): Promise<NextResponse> {
    const auth = await resolveRequestAuthContext(req, 'BookingCancelRequests');
    if (auth instanceof Response) return auth as NextResponse;
    const bizId = new URL(req.url).searchParams.get('biz_id') ?? '';
    if (!isUuid(bizId)) return invalid();
    try {
        return createSuccessResponse(undefined, { requests: await readOpenCancelRequests(getServiceClient(), bizId, auth.user.id) });
    } catch (error) {
        return createErrorResponse('internal', reportDatabaseError('BookingCancelRequests', error, serverCommonRu['server.common.loadFailed']), undefined, 500);
    }
}
