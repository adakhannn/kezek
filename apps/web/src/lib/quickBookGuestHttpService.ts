import { validateCreateGuestBookingParams } from '@core-domain/booking';
import { normalizePhoneE164 } from '@shared-client/validation';
import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { readBookingRequestIdentity } from '@/lib/bookingRequestHttp';
import { BOOKING_LIMIT_FAILURES } from '@/lib/bookingRequestService';
import { recordServerBookingSuccess } from '@/lib/funnelEventsService';
import { checkGuestBookingCaptcha, type BookingReceiptReader } from '@/lib/guestBookingCaptcha';
import {
    type QuickBookGuestInput,
    runQuickBookGuest,
} from '@/lib/quickBookGuestService';
import { knownRequestLocale } from '@/lib/serverMessages';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import { validateRequest } from '@/lib/validation/apiValidation';
import { quickBookGuestSchema } from '@/lib/validation/bookingSchemas';

type QuickBookGuestRequestBody = {
    biz_id: string;
    branch_id: string;
    service_id?: string;
    services?: { service_id: string; duration_min: number; order_index?: number }[];
    staff_id: string;
    any_staff?: boolean;
    start_at: string;
    client_name: string;
    client_phone: string;
    client_email?: string | null;
    client_note?: string;
};

function normalizeQuickBookGuestInput(
    raw: QuickBookGuestRequestBody,
): QuickBookGuestInput | NextResponse {
    const normalized = {
        ...raw,
        service_id:
            raw.service_id ??
            (raw.services?.[0] ? raw.services[0].service_id : undefined),
    };

    const domainValidation = validateCreateGuestBookingParams(normalized);
    if (!domainValidation.valid || !domainValidation.data) {
        return createErrorResponse(
            'validation',
            domainValidation.error || 'Invalid guest booking params',
            undefined,
            400,
        );
    }

    // The guest limits count phones in E.164 (+996: exactly 9 national digits); the booking command
    // normalises again with the same rules (normalize_booking_phone) and is the authority.
    const clientPhone = normalizePhoneE164(domainValidation.data.client_phone);
    if (!clientPhone) {
        const [error, message, status] = BOOKING_LIMIT_FAILURES.INVALID_GUEST_PHONE;
        return createErrorResponse(error, message, undefined, status);
    }

    return { ...domainValidation.data, client_phone: clientPhone };
}

export async function runQuickBookGuestHttp(req: Request): Promise<NextResponse> {
    const identity = readBookingRequestIdentity(req, true);
    if (identity instanceof NextResponse) return identity;

    const validationResult = await validateRequest(req, quickBookGuestSchema);
    if (!validationResult.success) {
        return validationResult.response;
    }

    const normalized = normalizeQuickBookGuestInput(
        validationResult.data as QuickBookGuestRequestBody,
    );
    if (normalized instanceof NextResponse) {
        return normalized;
    }

    const admin = createSupabaseAdminClient();
    // Security package 2: Turnstile when TURNSTILE_SECRET_KEY is set (a replay of an answered request
    // id needs no new token). After validation, so a malformed body never spends a verification.
    const readReceipt: BookingReceiptReader = async (requestId) => {
        const { data, error } = await admin
            .from('booking_creation_requests')
            .select('caller_hash, response')
            .eq('request_id', requestId)
            .maybeSingle();
        return error || !data ? null : { caller_hash: data.caller_hash, response: data.response };
    };
    const captcha = await checkGuestBookingCaptcha(req, identity, { readReceipt });
    if (captcha) return captcha;

    const result = await runQuickBookGuest(
        {
            admin,
            identity,
        },
        // From the request, not the body: a retry after a language switch stays the same booking request. A database
        // without 20261231260000 ignores the field.
        { ...normalized, client_locale: await knownRequestLocale() },
    );

    if (result instanceof NextResponse) {
        return result;
    }

    const staffId = result.staffId ?? normalized.staff_id;
    await recordServerBookingSuccess(admin, req, {
        bookingId: result.bookingId,
        bizId: normalized.biz_id,
        branchId: normalized.branch_id,
        serviceIds: normalized.services?.length ? normalized.services.map((service) => service.service_id) : [normalized.service_id],
        staffId,
        startAt: normalized.start_at,
    });

    return createSuccessResponse({
        booking_id: result.bookingId,
        confirmed: result.confirmed,
        staff_id: staffId,
    });
}
