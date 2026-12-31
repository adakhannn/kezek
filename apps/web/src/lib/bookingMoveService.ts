import type { CancelReason } from '@core-domain/booking';
import type { BookingMoveOptionsDto } from '@shared-client/types';
import type { SupabaseClient } from '@supabase/supabase-js';

import { serverAdministratorsRu } from '@/app/_components/i18n/dictionaries/serverAdministrators.ru';
import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { isDeskOnly } from '@/lib/administrator/branchHeld';
import { BOOKING_LIMIT_FAILURES, callBookingCommand, type BookingRequestSupabasePort } from '@/lib/bookingRequestService';
import { bookingCommandError, BookingSlotConflictError } from '@/lib/bookingSlotConflict';
import { managerAccessToBusiness } from '@/lib/businessManagerAccess';
import { getEmailFrom } from '@/lib/env';
import { logError } from '@/lib/log';
import { ParticipantDataService } from '@/lib/notifications/ParticipantDataService';
import type { BookingRow } from '@/lib/notifications/types';
import { appReachesClient } from '@/lib/notifications/whatsappRecipients';
import { listPushTokens } from '@/lib/pushTokens';
import { isConflictSqlState } from '@/lib/sqlConflict';

/**
 * The business moves a client's booking to another time or master (docs/BOOKING_CANCELLATION.md). The database commands of
 * 20261231220000 check the role, the time and the money; this is their one caller. The typed reason never goes to a log.
 */
export type BookingMoveInput = {
    startAt: string;
    staffId: string;
    reason: CancelReason;
    /** The open «Не смогу принять» this move answers; it must still be open. */
    cancelRequestId: string | null;
    /** The salon told the client itself. */
    clientTold: boolean;
};
export type BookingMoveFailure = { ok: false; status: number; error: string; message: string };
export type BookingMoveResult = { ok: true; startAt: string; endAt: string; staffId: string; eventId: string | null } | BookingMoveFailure;

const M = serverBookingRu;
const fail = (status: number, error: string, message: string): BookingMoveFailure => ({ ok: false, status, error, message });
const NOT_FOUND = fail(404, 'not_found', 'Запись не найдена');
const SLOT_TAKEN = fail(409, 'booking_slot_unavailable', M['server.booking.rescheduleSlotTaken']);
const TIME_UNAVAILABLE = fail(400, 'validation', M['server.booking.rescheduleTimeUnavailable']);
const UNAVAILABLE = fail(503, 'service_unavailable', M['server.booking.rescheduleUnavailable']);
const FAILURES: Readonly<Record<string, BookingMoveFailure>> = {
    BOOKING_NOT_FOUND: NOT_FOUND,
    BOOKING_FORBIDDEN: fail(403, 'forbidden', M['server.booking.moveForbidden']),
    BOOKING_REASON_INVALID: fail(400, 'cancel_reason_invalid', M['server.booking.moveReasonInvalid']),
    BOOKING_REQUEST_CONFLICT: fail(409, 'booking_request_conflict', M['server.booking.rescheduleRequestConflict']),
    BOOKING_CHANGED: fail(409, 'booking_changed', M['server.booking.rescheduleBookingChanged']),
    BOOKING_FINANCIAL_REVERSAL_REQUIRED: fail(409, 'financial_reversal_required', M['server.booking.moveFinancialLocked']),
    BOOKING_STATUS_NOT_RESCHEDULABLE: fail(409, 'not_reschedulable', M['server.booking.rescheduleNotConfirmed']),
    BOOKING_ALREADY_STARTED: fail(409, 'booking_already_started', M['server.booking.moveAlreadyStarted']),
    WALK_IN_RESCHEDULE_NOT_ALLOWED: fail(409, 'walk_in_reschedule_not_allowed', M['server.booking.moveQueueTicket']),
    CANCEL_REQUEST_CLOSED: fail(409, 'cancel_request_closed', M['server.booking.cancelRequestClosed']),
    RESCHEDULE_SAME_TIME: fail(400, 'validation', M['server.booking.moveNothingChanged']),
    STAFF_DOES_NOT_PERFORM_SERVICE: fail(400, 'staff_service_mismatch', M['server.booking.moveMasterService']),
    BOOKING_MOVE_PRICE_RISES: fail(409, 'move_price_rises', M['server.booking.movePriceRises']),
    BOOKING_MOVE_CLIENT_UNREACHABLE: fail(409, 'move_client_unreachable', M['server.booking.moveClientUnreachable']),
    BOOKING_MOVE_CLIENT_SOON: fail(409, 'move_client_soon', M['server.booking.moveClientSoon']),
    // The administrator takes the booking to their own card, where its number opens to them (20261231300000).
    ADMINISTRATOR_PHONE_LIMIT: fail(429, 'phone_limit', serverAdministratorsRu['server.administrators.ownCardPhoneLimit']),
    BOOKING_TOO_FAR_AHEAD: fail(BOOKING_LIMIT_FAILURES.BOOKING_TOO_FAR_AHEAD[2], BOOKING_LIMIT_FAILURES.BOOKING_TOO_FAR_AHEAD[0], BOOKING_LIMIT_FAILURES.BOOKING_TOO_FAR_AHEAD[1]),
    SCHEDULE_SLOT_TAKEN: SLOT_TAKEN,
    SCHEDULE_OUTSIDE_WORKING_HOURS: TIME_UNAVAILABLE,
};

function failureFor(error: { message: string; code?: string }): BookingMoveFailure | null {
    if (FAILURES[error.message]) return FAILURES[error.message];
    if (bookingCommandError(error) instanceof BookingSlotConflictError) return SLOT_TAKEN;
    // In the past, a dismissed master, a closed branch: the chosen time cannot be booked.
    if (error.code?.startsWith('22')) return TIME_UNAVAILABLE;
    // Lock timeout or serialization: nothing was committed; the same request may be sent again.
    return error.code === '55P03' || isConflictSqlState(error.code) ? UNAVAILABLE : null;
}

type BookingContact = { biz_id: string; branch_id: string | null; client_id: string | null; client_phone: string | null; client_name: string | null; client_email: string | null };

async function readBookingContact(admin: SupabaseClient, bookingId: string): Promise<BookingContact | null> {
    const { data, error } = await admin.from('bookings').select('biz_id, branch_id, client_id, client_phone, client_name, client_email').eq('id', bookingId).maybeSingle<BookingContact>();
    if (error) throw error;
    return data;
}

/**
 * Whether a message that says the booking moved reaches its client. A guest has none: an address or a number typed into the
 * form is never written to. WhatsApp does not count: its approved template is the plain confirmation with the new time, and
 * nothing in it says that it changed (until a template for a move exists). An app nobody has opened for two months does not count
 * either: it may be long gone (appReachesClient). Nothing is sent at all while the worker is off.
 */
export async function isBookingClientReachable(admin: SupabaseClient, booking: BookingContact): Promise<boolean> {
    if (!booking.client_id || process.env.BOOKING_NOTIFICATION_WORKER_ENABLED !== 'true') return false;
    const client = await new ParticipantDataService(admin, admin, true).getClientData(booking as unknown as BookingRow);
    if (client.telegramId && client.notifyTelegram && client.telegramVerified) return true;
    if (getEmailFrom().trim() && client.notifyEmail && client.notificationEmails.length > 0) return true;
    return appReachesClient(await listPushTokens(admin, [booking.client_id]), booking.client_id);
}

/** One day of free starts by master. Throws on a failure of the database itself; every refusal is an answer. */
export async function readBookingMoveOptions(admin: SupabaseClient, bookingId: string, actorId: string, day: string): Promise<{ ok: true; options: BookingMoveOptionsDto } | BookingMoveFailure> {
    const { data, error } = await admin.rpc('booking_move_options', { p_booking_id: bookingId, p_actor_id: actorId, p_day: day });
    if (error) {
        const failure = failureFor(error);
        if (failure) return failure;
        throw error;
    }
    const booking = await readBookingContact(admin, bookingId);
    if (!booking) return NOT_FOUND;
    const options = data as unknown as Omit<BookingMoveOptionsDto, 'client_reachable' | 'client_phone'>;
    // An administrator of the branch opens a number one at a time on the booking's card, where it is counted.
    const desk = await isDeskOnly(admin, actorId, booking.branch_id, async () => await managerAccessToBusiness(admin, actorId, booking.biz_id) === 'manager');
    return { ok: true, options: { ...options, client_reachable: await isBookingClientReachable(admin, booking), client_phone: desk ? null : booking.client_phone } };
}

/** Moves the booking. The same request id answers the same: a lost response is repeated, not moved twice. */
export async function moveBookingByBusiness(admin: SupabaseClient, requestId: string, bookingId: string, actorId: string, input: BookingMoveInput): Promise<BookingMoveResult> {
    const booking = await readBookingContact(admin, bookingId);
    if (!booking) return NOT_FOUND;
    const result = await callBookingCommand(admin as unknown as BookingRequestSupabasePort, 'move_booking_by_business', {
        p_request_id: requestId, p_booking_id: bookingId, p_biz_id: booking.biz_id, p_actor_id: actorId,
        p_new_staff: input.staffId, p_new_start: input.startAt,
        p_reason_code: input.reason.reason_code, p_reason_text: input.reason.reason_text ?? null,
        p_cancel_request_id: input.cancelRequestId, p_client_told: input.clientTold,
        p_client_reachable: input.clientTold || await isBookingClientReachable(admin, booking),
    });
    if (!result) return UNAVAILABLE;
    if (result.error) {
        const failure = failureFor(result.error);
        if (!failure) logError('BookingMove', 'Move command failed', { bookingId, sqlState: result.error.code ?? null });
        return failure ?? fail(500, 'internal', serverCommonRu['server.common.saveFailed']);
    }
    const row = result.data as { moved?: unknown; start_at?: unknown; end_at?: unknown; staff_id?: unknown; event_id?: unknown } | null;
    if (row?.moved !== true || typeof row.start_at !== 'string' || typeof row.end_at !== 'string' || typeof row.staff_id !== 'string') return UNAVAILABLE;
    return { ok: true, startAt: row.start_at, endAt: row.end_at, staffId: row.staff_id, eventId: typeof row.event_id === 'string' ? row.event_id : null };
}
