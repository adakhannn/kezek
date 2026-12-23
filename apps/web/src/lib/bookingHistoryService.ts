import { cancelledBy, isCancelReasonCode } from '@core-domain/booking';
import type { BookingCancellationDto, BookingCancelReasonCode, BookingCorrectionDto, BookingHistoryActionsDto, BookingHistoryDto, BookingHistoryEventDto, BookingHistoryRequestDto, BookingMoveDto } from '@shared-client/types';

/**
 * The booking history of 20261231160000 (docs/BOOKING_CANCELLATION.md), read with the service role:
 * booking_cancellation and booking_move_notice (20261231220000) for the messages and for whoever may open the booking,
 * booking_history for the team (the SQL checks the reader). The typed reason never goes to a log.
 */

type HistoryRpcPort = {
    rpc(name: 'booking_cancellation' | 'booking_move_notice', args: { p_booking_id: string }): PromiseLike<{ data: unknown; error: unknown }>;
    rpc(name: 'booking_history', args: { p_booking_id: string; p_actor_id: string }): PromiseLike<{ data: unknown; error: unknown }>;
};

/** The cancellation with its author: for the team's messages only. */
export type BookingCancellation = BookingCancellationDto & {
    actorId: string | null;
    actorRole: BookingHistoryEventDto['actor_role'];
    actorName: string | null;
    via: BookingHistoryEventDto['via'];
    bizSlug: string | null;
    /** The client cancelled right after the business moved the booking. */
    afterMove: boolean;
};

/** The move with its author and the people it concerns: for the team's messages only. */
export type BookingMove = BookingMoveDto & {
    clientTold: boolean;
    actorId: string | null;
    actorRole: BookingHistoryEventDto['actor_role'];
    actorName: string | null;
    /** The master it was taken from: the account, or the card's e-mail when there is none. */
    oldMaster: { userId: string | null; name: string | null; email: string | null } | null;
    managerIds: string[];
};

const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value : null;
const reasonCode = (value: unknown): BookingCancelReasonCode | null => isCancelReasonCode(value) ? value : null;
const record = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

/** Null: the booking is not cancelled, or it was cancelled before the history existed. Throws on a failed read. */
export async function readBookingCancellation(admin: unknown, bookingId: string): Promise<BookingCancellation | null> {
    const { data, error } = await (admin as HistoryRpcPort).rpc('booking_cancellation', { p_booking_id: bookingId });
    if (error) throw error;
    const row = record(data);
    if (!row) return null;
    return {
        by: cancelledBy(row.actor_role),
        reason_code: reasonCode(row.reason_code),
        reason_text: text(row.reason_text),
        actorId: text(row.actor_id),
        actorRole: (text(row.actor_role) ?? 'system') as BookingCancellation['actorRole'],
        actorName: text(row.actor_name),
        via: (text(row.via) ?? 'job') as BookingCancellation['via'],
        bizSlug: text(row.biz_slug),
        afterMove: row.after_move === true,
    };
}

/** What a client may know: the side and the reason, never who in the salon. */
export function publicCancellation(cancellation: BookingCancellation | null): BookingCancellationDto | null {
    return cancellation && { by: cancellation.by, reason_code: cancellation.reason_code, reason_text: cancellation.reason_text };
}

/** Null: the booking is not where the business moved it (never moved, moved on, cancelled). Throws on a failed read. */
export async function readBookingMove(admin: unknown, bookingId: string): Promise<BookingMove | null> {
    const { data, error } = await (admin as HistoryRpcPort).rpc('booking_move_notice', { p_booking_id: bookingId });
    if (error) throw error;
    const row = record(data);
    if (!row) return null;
    const [oldStart, oldEnd, start, end] = [text(row.old_start_at), text(row.old_end_at), text(row.start_at), text(row.end_at)];
    if (!oldStart || !oldEnd || !start || !end) throw new Error('BOOKING_MOVE_INVALID_ANSWER');
    const master = record(row.old_master);
    return {
        old_start_at: oldStart, old_end_at: oldEnd, start_at: start, end_at: end,
        staff_changed: row.staff_changed === true,
        old_staff_name: text(row.old_staff_name), new_staff_name: text(row.new_staff_name),
        reason_code: reasonCode(row.reason_code), reason_text: text(row.reason_text),
        clientTold: row.client_told === true,
        actorId: text(row.actor_id),
        actorRole: (text(row.actor_role) ?? 'system') as BookingMove['actorRole'],
        actorName: text(row.actor_name),
        oldMaster: master && { userId: text(master.user_id), name: text(master.full_name), email: text(master.email) },
        managerIds: Array.isArray(row.manager_ids) ? row.manager_ids.filter((id): id is string => typeof id === 'string') : [],
    };
}

/** What the client may know: was and is, the master and the reason, never who in the salon. Nothing after the start. */
export function publicMove(move: BookingMove | null, now: Date = new Date()): BookingMoveDto | null {
    return move && Date.parse(move.start_at) > now.getTime() ? {
        old_start_at: move.old_start_at, old_end_at: move.old_end_at, start_at: move.start_at, end_at: move.end_at,
        staff_changed: move.staff_changed, old_staff_name: move.old_staff_name, new_staff_name: move.new_staff_name,
        reason_code: move.reason_code, reason_text: move.reason_text,
    } : null;
}

/** «Выполнено» or «Не пришёл» may still be corrected; null when not, and on a database without 20261231660000. */
function correctionOf(value: unknown): BookingCorrectionDto | null {
    const row = record(value);
    const until = text(row?.until);
    return row && until && (row.to === 'paid' || row.to === 'no_show') ? { to: row.to, until, allowed: row.allowed === true } : null;
}

/** Null: no such booking, or it is not the reader's to see. Throws on a failed read. */
export async function readBookingHistory(admin: unknown, bookingId: string, actorId: string): Promise<BookingHistoryDto | null> {
    const { data, error } = await (admin as HistoryRpcPort).rpc('booking_history', { p_booking_id: bookingId, p_actor_id: actorId });
    if (error) {
        const message = String((error as { message?: unknown }).message ?? '');
        if (message === 'BOOKING_NOT_FOUND' || message === 'BOOKING_FORBIDDEN') return null;
        throw error;
    }
    const row = record(data);
    if (!row || typeof row.created_at !== 'string') throw new Error('BOOKING_HISTORY_INVALID_ANSWER');
    // Both absent on a database without 20261231200000: no buttons then; can_move only with 20261231220000.
    const actions = record(row.actions);
    const request = record(row.request);
    const author = record(row.created_by);
    return {
        created_at: row.created_at,
        created_by: author && text(author.actor_role) ? {
            actor_role: author.actor_role, actor_name: text(author.actor_name), via: text(author.via) ?? 'cabinet',
        } as BookingHistoryDto['created_by'] : null,
        events: (Array.isArray(row.events) ? row.events : []) as BookingHistoryEventDto[],
        request: request as BookingHistoryRequestDto | null,
        correction: correctionOf(row.correction),
        actions: actions && Object.fromEntries((['can_cancel', 'can_request', 'can_withdraw', 'can_decide', 'can_move'] as const)
            .map((key) => [key, actions[key] === true])) as BookingHistoryActionsDto | null,
    };
}
