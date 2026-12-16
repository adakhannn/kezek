import { CANCEL_REASON_CODES, CANCEL_REASON_TEXT_MAX, CANCEL_REASON_TEXT_MIN, normalizeCancelReasonText, type CancelReason } from '@core-domain/booking';
import type { NextResponse } from 'next/server';
import { z } from 'zod';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { createErrorResponse } from '@/lib/apiErrorHandler';

/** The reason of a cancellation by the business (docs/BOOKING_CANCELLATION.md). */
export const cancelReasonSchema: z.ZodType<CancelReason> = z.object({
    reason_code: z.enum(CANCEL_REASON_CODES),
    reason_text: z.string().transform(normalizeCancelReasonText).pipe(z.string().max(CANCEL_REASON_TEXT_MAX)).optional(),
}).strict().refine(
    (reason) => reason.reason_code !== 'other' || (reason.reason_text?.length ?? 0) >= CANCEL_REASON_TEXT_MIN,
    { message: 'reason_text is required for reason_code other', path: ['reason_text'] },
);

/** `reason: null`: the body names no reason. `invalid`: it names something else than a reason. */
export type CancelReasonBody = { ok: true; reason: CancelReason | null } | { ok: false };

/**
 * The optional reason in the body of a cancel command. No body and `{}` are the same: installed apps of before the
 * change and the client's own cancellation send none.
 */
export async function readCancelReason(req: Request): Promise<CancelReasonBody> {
    const text = await req.text();
    if (!text.trim()) return { ok: true, reason: null };
    let body: unknown;
    try { body = JSON.parse(text); } catch { return { ok: false }; }
    if (body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 0) return { ok: true, reason: null };
    const parsed = cancelReasonSchema.safeParse(body);
    return parsed.success ? { ok: true, reason: parsed.data } : { ok: false };
}

export function cancelReasonResponse(kind: 'required' | 'invalid'): NextResponse {
    return kind === 'required'
        ? createErrorResponse('cancel_reason_required', serverBookingRu['server.booking.cancelReasonRequired'], undefined, 400)
        : createErrorResponse('cancel_reason_invalid', serverBookingRu['server.booking.cancelReasonInvalid'], undefined, 400);
}
