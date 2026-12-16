import type { CancelReason } from '@core-domain/booking';
import type { BookingCancelRequestRowDto } from '@shared-client/types';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { bookingCancellationError } from '@/lib/bookingCancellationError';
import type { DbClient } from '@/lib/supabaseTypes';

/**
 * «Не смогу принять» (docs/BOOKING_CANCELLATION.md): a master asks, the managers decide. The database commands
 * (20261231200000) check the role, the booking and the order of the steps; this is their one caller. The typed reason
 * never goes to a log.
 */
export type CancelRequestAction =
    | { action: 'request'; reason: CancelReason }
    | { action: 'withdraw' }
    | { action: 'decline'; requestId: string }
    | { action: 'accept'; requestId: string; reason: CancelReason };

export type CancelRequestFailure = { ok: false; status: 400 | 403 | 404 | 409; error: string; message: string };
/** `eventId`: the queued message to send at once, or null when there is none (a repeat, a withdrawal, a cancellation). */
export type CancelRequestResult = { ok: true; already: boolean; eventId: string | null } | CancelRequestFailure;

const M = serverBookingRu;
const FAILURES: Record<string, CancelRequestFailure> = {
    BOOKING_FORBIDDEN: { ok: false, status: 403, error: 'forbidden', message: M['server.booking.cancelForbidden'] },
    CANCEL_REQUEST_NOT_FOUND: { ok: false, status: 404, error: 'cancel_request_not_found', message: M['server.booking.cancelRequestClosed'] },
    CANCEL_REQUEST_CLOSED: { ok: false, status: 409, error: 'cancel_request_closed', message: M['server.booking.cancelRequestClosed'] },
    CANCEL_REQUEST_LIMIT: { ok: false, status: 409, error: 'cancel_request_limit', message: M['server.booking.cancelRequestLimit'] },
};

const errorMessage = (error: unknown) => String((error as { message?: unknown } | null)?.message ?? '');

/** Runs one step. Throws on a failure of the database itself; every refusal is an answer. */
export async function runCancelRequestAction(admin: DbClient, bookingId: string, actorId: string, step: CancelRequestAction): Promise<CancelRequestResult> {
    const booking = { p_booking_id: bookingId, p_actor_id: actorId };
    const reason = 'reason' in step
        ? { p_reason_code: step.reason.reason_code, ...(step.reason.reason_text ? { p_reason_text: step.reason.reason_text } : {}) }
        : null;
    const { data, error } = step.action === 'request'
        ? await admin.rpc('request_booking_cancel', { ...booking, ...reason! })
        : step.action === 'withdraw'
            ? await admin.rpc('withdraw_booking_cancel_request', booking)
            : await admin.rpc('decide_booking_cancel_request', { ...booking, p_request_id: step.requestId, p_decision: step.action, ...(reason ?? {}) });
    if (error) {
        const failure = FAILURES[errorMessage(error)] ?? bookingCancellationError(error);
        if (failure) return failure;
        throw error;
    }
    const row = (data ?? {}) as { already?: unknown; event_id?: unknown };
    return { ok: true, already: row.already === true, eventId: typeof row.event_id === 'string' ? row.event_id : null };
}

/** The open requests the account may see in this business: every one for a manager, their own for a master. */
export async function readOpenCancelRequests(admin: DbClient, bizId: string, actorId: string): Promise<BookingCancelRequestRowDto[]> {
    const { data, error } = await admin.rpc('booking_cancel_requests_open', { p_biz_id: bizId, p_actor_id: actorId });
    if (error) throw error;
    return (Array.isArray(data) ? data : []) as unknown as BookingCancelRequestRowDto[];
}
