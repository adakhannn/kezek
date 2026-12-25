import { validateCreateBookingParams } from '@core-domain/booking';
import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { readBookingRequestIdentity, type BookingRequestIdentity } from '@/lib/bookingRequestHttp';
import { recordServerBookingSuccess } from '@/lib/funnelEventsService';
import { runQuickHold } from '@/lib/quickHoldService';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import { validateRequest } from '@/lib/validation/apiValidation';
import { quickHoldSchema } from '@/lib/validation/bookingSchemas';

export type QuickHoldRequestBody = {
    biz_id: string;
    branch_id?: string;
    service_id?: string;
    services?: { service_id: string; duration_min: number; order_index?: number }[];
    staff_id: string;
    /** «Любой мастер»: staff_id is the one shown for this time. */
    any_staff?: boolean;
    start_at: string;
    /** Someone else comes: their name (bookings.for_other). */
    visitor_name?: string;
    /** The client's own number when the account has none: goes to the booking and to the empty profile. */
    client_phone?: string;
    /** What the client asks for with this visit (bookings.client_note). */
    client_note?: string;
};

function normalizeQuickHoldInput(raw: QuickHoldRequestBody) {
    const normalized = {
        ...raw,
        service_id:
            raw.service_id ??
            (raw.services?.[0] ? raw.services[0].service_id : undefined),
    };

    const domainValidation = validateCreateBookingParams(normalized);
    if (!domainValidation.valid || !domainValidation.data) {
        return createErrorResponse(
            'validation',
            domainValidation.error || 'Неверные параметры бронирования',
            undefined,
            400,
        );
    }

    return domainValidation.data;
}

export async function runQuickHoldHttp(req: Request): Promise<NextResponse> {
    const authContext = await resolveRequestAuthContext(req, 'QuickHold');
    if (authContext instanceof Response) {
        return authContext as NextResponse;
    }

    const identity = readBookingRequestIdentity(req, false);
    if (identity instanceof NextResponse) return identity;

    const validationResult = await validateRequest(req, quickHoldSchema);
    if (!validationResult.success) {
        return validationResult.response;
    }

    const booked = await createSignedInQuickHold(req, { actorId: authContext.user.id, identity }, validationResult.data as QuickHoldRequestBody);
    if (booked instanceof Response) return booked as NextResponse;

    return createSuccessResponse({
        booking_id: booked.bookingId,
        confirmed: true,
        staff_id: booked.staffId,
    });
}

/**
 * The signed-in client booking command of the salon page (POST /api/quick-hold) after its HTTP checks: domain validation,
 * create_confirmed_booking with the client's verified id (online booking: horizon, limits, notifications,
 * created_via = 'online'), then the server-side booking_success under the request's funnel session header. The client
 * booking chat confirms its drafts through this same function (docs/assistant/ASSISTANT.md §v3), so both paths are one.
 * staffId: the master who got the client; with any_staff not always the one of the request.
 */
export async function createSignedInQuickHold(
    req: Request,
    deps: { actorId: string; identity: BookingRequestIdentity },
    raw: QuickHoldRequestBody,
): Promise<NextResponse | { bookingId: string; staffId: string }> {
    const normalized = normalizeQuickHoldInput(raw);
    if (normalized instanceof Response) {
        return normalized as NextResponse;
    }

    const admin = createSupabaseAdminClient();
    const result = await runQuickHold({ admin, actorId: deps.actorId, identity: deps.identity }, normalized);
    if (result instanceof NextResponse) return result;

    const staffId = result.staffId ?? normalized.staff_id;
    await recordServerBookingSuccess(admin, req, {
        bookingId: result.bookingId,
        bizId: normalized.biz_id,
        branchId: normalized.branch_id ?? null,
        serviceIds: normalized.services?.length ? normalized.services.map((service) => service.service_id) : [normalized.service_id],
        staffId,
        startAt: normalized.start_at,
    });
    return { bookingId: result.bookingId, staffId };
}
