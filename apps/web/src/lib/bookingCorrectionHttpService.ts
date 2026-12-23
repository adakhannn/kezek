import type { NextResponse } from 'next/server';
import { z } from 'zod';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse, createSuccessResponse, reportDatabaseError } from '@/lib/apiErrorHandler';
import { AMOUNT_INVALID, correctBookingStatus } from '@/lib/bookingCorrectionService';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getRouteParamUuid } from '@/lib/routeParams';
import { requestLocale, translateServerMessage } from '@/lib/serverMessages';
import { getServiceClient } from '@/lib/supabaseService';

const bodySchema = z.object({
    attended: z.boolean(),
    apply: z.boolean().optional(),
    amount: z.number().min(0).max(100_000_000).optional(),
    payment_method: z.enum(['cash', 'card', 'transfer']).optional(),
    revision: z.number().int().min(0).optional(),
}).strict();

/**
 * POST /api/bookings/[id]/correct-status: the owner corrects «Выполнено» to «Не пришёл» or back within a day, on the site (cookie)
 * and in the app (Bearer). Without `apply` it only answers what would change. The database checks who, until when and the money.
 */
export async function runBookingCorrectionHttp(req: Request, context: unknown): Promise<NextResponse> {
    const bookingId = await getRouteParamUuid(context, 'id');
    const auth = await resolveRequestAuthContext(req, 'BookingCorrection');
    if (auth instanceof Response) return auth as NextResponse;
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
        const sum = parsed.error.issues.every((issue) => issue.path[0] === 'amount' || issue.path[0] === 'payment_method');
        return sum ? createErrorResponse(AMOUNT_INVALID.error, AMOUNT_INVALID.message, undefined, AMOUNT_INVALID.status)
            : createErrorResponse('validation', serverCommonRu['server.common.validationError'], undefined, 400);
    }
    const { attended, apply, amount, payment_method, revision } = parsed.data;
    try {
        const result = await correctBookingStatus(getServiceClient(), bookingId, auth.user.id, {
            attended, apply: apply === true, amount: amount ?? null, paymentMethod: payment_method ?? null, revision: revision ?? null,
            reason: translateServerMessage(serverBookingRu['server.booking.correctionReason'], await requestLocale()),
        });
        return result.ok ? createSuccessResponse(result.data) : createErrorResponse(result.error, result.message, result.details, result.status);
    } catch (error) {
        return createErrorResponse('internal', reportDatabaseError('BookingCorrection', error, serverCommonRu['server.common.saveFailed']), undefined, 500);
    }
}
