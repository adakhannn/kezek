import type { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { bookingCancellationError } from '@/lib/bookingCancellationError';
import { checkRateLimit, rateLimitDeniedResponse } from '@/lib/rateLimit';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';

/** Ten thousand combinations of four digits: ten tries an hour for one booking, from whatever address they come. */
const TRIES = { maxRequests: 10, windowMs: 60 * 60_000 };

/**
 * POST /api/bookings/[id]/guest-cancel: a person who booked without an account cancels the booking from its page (W-024). The link alone is
 * not enough, it may have been sent to somebody else: the last four digits of the phone tell the one who booked. The business is told by
 * the same trigger as after any other cancellation.
 */
export async function runGuestCancelHttp(req: Request, context: unknown): Promise<NextResponse> {
    const bookingId = await getRouteParamUuid(context, 'id');
    const body = (await req.json().catch(() => null)) as { phone_end?: unknown } | null;
    const phoneEnd = typeof body?.phone_end === 'string' ? body.phone_end.trim() : '';
    const mismatch = bookingCancellationError({ message: 'BOOKING_PHONE_MISMATCH' })!;
    if (!/^\d{4}$/.test(phoneEnd)) return createErrorResponse('validation', mismatch.message, undefined, 400);

    const tries = await checkRateLimit(req, { ...TRIES, identifier: bookingId }, '/api/bookings/[id]/guest-cancel/booking');
    if (!tries.success) return rateLimitDeniedResponse(tries);

    const { error } = await getServiceClient().rpc('cancel_booking_by_guest', { p_booking_id: bookingId, p_phone_end: phoneEnd });
    if (error) {
        const failure = bookingCancellationError(error);
        if (!failure) throw error;
        return createErrorResponse(failure.error, failure.message, undefined, failure.status);
    }
    return createSuccessResponse();
}
