import type { BookingCorrectionResultDto, ShiftMoneyDto, VisitPaymentMethod } from '@shared-client/types';
import type { SupabaseClient } from '@supabase/supabase-js';

import { serverBookingRu as M } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { callBookingCommand, type BookingRequestSupabasePort } from '@/lib/bookingRequestService';
import { logError } from '@/lib/log';
import { sectionOffFailure } from '@/lib/sections/sectionOff';
import { isConflictSqlState } from '@/lib/sqlConflict';

/**
 * The owner corrects «Выполнено» to «Не пришёл» or back within a day (docs/FINANCE_RULES.md). Who may, until when and every sum
 * are decided by correct_booking_status_command (20261231660000); this is its one caller.
 */
export type BookingCorrectionInput = {
    attended: boolean;
    /** False: only what would change; the database rolls it back. */
    apply: boolean;
    /** The price of the visit before its discount, when the shift of the day is closed and has no line of it. */
    amount: number | null;
    paymentMethod: VisitPaymentMethod | null;
    /** The shift the owner saw. */
    revision: number | null;
    /** Kept with a package visit or a promotion that goes back, in the owner's language. */
    reason: string;
};
export type BookingCorrectionFailure = { ok: false; status: number; error: string; message: string; details?: unknown };

const fail = (status: number, error: string, message: string): BookingCorrectionFailure => ({ ok: false, status, error, message });
const NOT_FOUND = fail(404, 'not_found', M['server.booking.bookingNotFound']);
const CHANGED = fail(409, 'booking_changed', M['server.booking.rescheduleBookingChanged']);
export const AMOUNT_INVALID = fail(400, 'amount_invalid', M['server.booking.correctionAmountInvalid']);
const BUSY = fail(503, 'service_unavailable', M['server.booking.correctionBusy']);
const FAILURES: Readonly<Record<string, BookingCorrectionFailure>> = {
    BOOKING_NOT_FOUND: NOT_FOUND,
    BOOKING_FORBIDDEN: fail(403, 'forbidden', M['server.booking.correctionForbidden']),
    BOOKING_CHANGED: CHANGED,
    CORRECTION_NOT_FINISHED: fail(409, 'not_finished', M['server.booking.correctionNotFinished']),
    CORRECTION_TOO_LATE: fail(409, 'correction_too_late', M['server.booking.correctionTooLate']),
    CORRECTION_HAS_REVIEW: fail(409, 'correction_has_review', M['server.booking.correctionHasReview']),
    CORRECTION_TIME_TAKEN: fail(409, 'booking_slot_unavailable', M['server.booking.correctionTimeTaken']),
    CORRECTION_AMOUNT_REQUIRED: fail(400, 'amount_required', M['server.booking.correctionAmountRequired']),
    CORRECTION_AMOUNT_INVALID: AMOUNT_INVALID,
    SHIFT_STALE: fail(409, 'shift_changed', M['server.booking.correctionShiftChanged']),
    PACKAGE_CANCELLED: fail(409, 'package_cancelled', M['server.booking.correctionPackageCancelled']),
    CERTIFICATE_CANCELLED: fail(409, 'certificate_cancelled', M['server.booking.correctionCertificateCancelled']),
};

function failureFor(error: { message: string; code?: string }): BookingCorrectionFailure | null {
    if (FAILURES[error.message]) return FAILURES[error.message];
    // The visit is in a closed shift while «Финансы» are off: its money cannot be counted again.
    const off = sectionOffFailure(error, 'finance');
    if (off) return { ...off, message: M['server.booking.correctionFinanceOff'] };
    // Another command holds the shift or the booking: nothing was written.
    if (error.code === '55P03' || error.code === '57014' || error.code === '40P01') return BUSY;
    return isConflictSqlState(error.code) ? CHANGED : null;
}

const record = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value : null;
const money = (value: unknown): ShiftMoneyDto | null => {
    const row = record(value);
    return row && { total: Number(row.total), master: Number(row.master), salon: Number(row.salon) };
};

/** Null for an answer that is not one of the command. */
function readResult(bookingId: string, data: unknown): BookingCorrectionResultDto | null {
    const row = record(data);
    if (row?.ok !== true || (row.status !== 'paid' && row.status !== 'no_show')) return null;
    const [benefit, line, sum, shift] = [record(row.benefit), record(row.line), record(row.sum), record(row.shift)];
    return {
        booking_id: bookingId, status: row.status, applied: row.applied === true, already: row.already === true, until: text(row.until),
        money: row.money === 'moved' || row.money === 'entered' || row.money === 'to_enter' ? row.money : 'none',
        benefit: benefit && { kind: benefit.kind === 'promotion' ? 'promotion' : 'package', name_ru: text(benefit.name_ru), name_ky: text(benefit.name_ky), name_en: text(benefit.name_en) },
        line: line && {
            amount: Number(line.amount), discount: Number(line.discount), tips: Number(line.tips), consumables: Number(line.consumables),
            payment_method: text(line.payment_method) ?? 'cash', restored: line.restored === true,
            certificate: Number(line.certificate ?? 0), certificate_short: Number(line.certificate_short ?? 0),
        },
        sum: sum && { base: Number(sum.base) },
        shift: shift && {
            id: String(shift.id), day: String(shift.day), status: shift.status === 'closed' ? 'closed' : 'open', revision: Number(shift.revision),
            before: money(shift.before), after: money(shift.after),
        },
    };
}

/** Throws only on a failed read of the booking; every refusal of the command is an answer. */
export async function correctBookingStatus(
    admin: SupabaseClient, bookingId: string, actorId: string, input: BookingCorrectionInput,
): Promise<{ ok: true; data: BookingCorrectionResultDto } | BookingCorrectionFailure> {
    const { data: booking, error } = await admin.from('bookings').select('biz_id').eq('id', bookingId).maybeSingle<{ biz_id: string | null }>();
    if (error) throw error;
    if (!booking?.biz_id) return NOT_FOUND;
    const answer = await callBookingCommand(admin as unknown as BookingRequestSupabasePort, 'correct_booking_status_command', {
        p_booking_id: bookingId, p_biz_id: booking.biz_id, p_actor_id: actorId, p_attended: input.attended, p_reason: input.reason, p_apply: input.apply,
        p_amount: input.amount, p_payment_method: input.paymentMethod, p_expected_revision: input.revision,
    });
    // The outcome is unknown: the same request again answers «already» when it was done.
    if (!answer) return BUSY;
    if (answer.error) {
        const failure = failureFor(answer.error);
        if (!failure) logError('BookingCorrection', 'Correction command failed', { bookingId, sqlState: answer.error.code ?? null });
        return failure ?? fail(500, 'internal', serverCommonRu['server.common.saveFailed']);
    }
    const data = readResult(bookingId, answer.data);
    return data ? { ok: true, data } : fail(500, 'internal', serverCommonRu['server.common.saveFailed']);
}
