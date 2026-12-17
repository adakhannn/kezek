import { NextResponse } from 'next/server';
import { z } from 'zod';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse, createSuccessResponse, reportDatabaseError } from '@/lib/apiErrorHandler';
import { cancelReasonSchema } from '@/lib/bookingCancelReason';
import { moveBookingByBusiness, readBookingMoveOptions, type BookingMoveInput } from '@/lib/bookingMoveService';
import { readBookingRequestIdentity } from '@/lib/bookingRequestHttp';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbClient } from '@/lib/supabaseTypes';
import { bookingRescheduleSchema } from '@/lib/validation/bookingSchemas';
import { scheduleQueueNotification } from '@/lib/walkInQueue/queueNotifyNow';

export const invalidMoveRequest = () => createErrorResponse('validation', serverCommonRu['server.common.validationError'], undefined, 400);

/** A real calendar day: 2026-02-30 and 2026-99-99 are not. */
export const isDay = (value: string) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
    return !!date && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};

const placeSchema = bookingRescheduleSchema.extend({
    staff_id: z.string().uuid(),
    cancel_request_id: z.string().uuid().nullish(),
    client_told: z.boolean().optional(),
}).strict();

/** GET /api/bookings/[id]/move?day=YYYY-MM-DD: the masters of the branch who can take the visit and their free starts. */
export async function runBookingMoveOptionsHttp(req: Request, context: unknown): Promise<NextResponse> {
    const bookingId = await getRouteParamUuid(context, 'id');
    const auth = await resolveRequestAuthContext(req, 'BookingMove');
    if (auth instanceof Response) return auth as NextResponse;
    const day = new URL(req.url).searchParams.get('day') ?? '';
    if (!isDay(day)) return invalidMoveRequest();
    try {
        const result = await readBookingMoveOptions(getServiceClient(), bookingId, auth.user.id, day);
        return result.ok ? createSuccessResponse(result.options) : createErrorResponse(result.error, result.message, undefined, result.status);
    } catch (error) {
        return createErrorResponse('internal', reportDatabaseError('BookingMove', error, serverCommonRu['server.common.loadFailed']), undefined, 500);
    }
}

/** POST /api/bookings/[id]/move: the site's cookie and the app's Bearer token. The database checks who may and where to. */
export async function runBookingMoveHttp(req: Request, context: unknown): Promise<NextResponse> {
    const bookingId = await getRouteParamUuid(context, 'id');
    const auth = await resolveRequestAuthContext(req, 'BookingMove');
    if (auth instanceof Response) return auth as NextResponse;
    return runMove(req, getServiceClient(), bookingId, auth.user.id);
}

async function readMove(req: Request): Promise<BookingMoveInput | NextResponse> {
    const body = await req.json().catch(() => null) as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return invalidMoveRequest();
    const { reason_code, reason_text, ...rest } = body as Record<string, unknown>;
    const place = placeSchema.safeParse(rest);
    if (!place.success) return invalidMoveRequest();
    const reason = cancelReasonSchema.safeParse({ reason_code, ...(reason_text === undefined ? {} : { reason_text }) });
    if (!reason.success) return createErrorResponse('cancel_reason_invalid', serverBookingRu['server.booking.moveReasonInvalid'], undefined, 400);
    return {
        startAt: place.data.start_at, staffId: place.data.staff_id, reason: reason.data,
        cancelRequestId: place.data.cancel_request_id ?? null, clientTold: place.data.client_told === true,
    };
}

/** The move itself, for whoever the caller has already recognised: an account, or the open reception desk. */
export async function runMove(req: Request, db: DbClient, bookingId: string, actorId: string): Promise<NextResponse> {
    const identity = readBookingRequestIdentity(req, false);
    if (identity instanceof NextResponse) return identity;
    const input = await readMove(req);
    if (input instanceof NextResponse) return input;
    try {
        const result = await moveBookingByBusiness(db, identity.requestId, bookingId, actorId, input);
        if (!result.ok) return createErrorResponse(result.error, result.message, undefined, result.status);
        // The client hears at once; what is not sent now the cron sends.
        scheduleQueueNotification(result.eventId);
        return createSuccessResponse({ booking_id: bookingId, start_at: result.startAt, end_at: result.endAt, staff_id: result.staffId, moved: true });
    } catch (error) {
        return createErrorResponse('internal', reportDatabaseError('BookingMove', error, serverCommonRu['server.common.saveFailed']), undefined, 500);
    }
}
