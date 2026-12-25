import type { BookingCancelReasonCode, BookingHistoryEventDto } from './types';

/**
 * How a change of a booking is told in its history (docs/BOOKING_CANCELLATION.md), the same on the site and in the app;
 * each side has the words in its own dictionaries.
 */
export type BookingEventReason =
    | { kind: 'code'; code: Exclude<BookingCancelReasonCode, 'other'> }
    | { kind: 'text'; text: string }
    | { kind: 'not_stated' };

/** What a «Не смогу принять» says: the typed text, the master's «Не смогу в это время», or another ready-made reason. */
export function requestReasonLabel(request: { reason_code: BookingCancelReasonCode; reason_text: string | null }):
    { kind: 'text'; text: string } | { kind: 'busy' } | { kind: 'code'; code: BookingCancelReasonCode } {
    if (request.reason_text) return { kind: 'text', text: request.reason_text };
    return request.reason_code === 'master_unavailable' ? { kind: 'busy' } : { kind: 'code', code: request.reason_code };
}

/**
 * The reason line of a cancellation, of a move by the business or of a master's «Не смогу принять», or null when none is due: a client or the system gives none, and the live queue
 * has its own words. «Not stated»: an app of before the change, or a typed reason erased with the client's data.
 */
export function bookingEventReason(
    event: Pick<BookingHistoryEventDto, 'kind' | 'actor_role' | 'via' | 'reason_code' | 'reason_text'>,
): BookingEventReason | null {
    // A move has a reason when the business made it; the client's own has none, and neither is asked why.
    if (event.kind === 'moved' || event.kind === 'staff_changed') {
        if (!event.reason_code) return null;
    } else if (event.kind !== 'cancelled' && event.kind !== 'cancel_requested') return null;
    if (event.reason_code && event.reason_code !== 'other') return { kind: 'code', code: event.reason_code };
    if (event.reason_code === 'other') return event.reason_text ? { kind: 'text', text: event.reason_text } : { kind: 'not_stated' };
    const team = event.actor_role !== 'client' && event.actor_role !== 'system';
    return team && event.via !== 'queue' ? { kind: 'not_stated' } : null;
}

/**
 * The word for who did it. The role manager was retired on 18 December 2026 (20261231330100); an event written before keeps
 * 'manager' and is told as the business-wide role it was, «администратор».
 */
export function bookingActorRole(role: BookingHistoryEventDto['actor_role']): Exclude<BookingHistoryEventDto['actor_role'], 'manager'> {
    return role === 'manager' ? 'admin' : role;
}

/** The reason of a move as its client reads it; null when there is none to tell, or the client asked for it. */
export function moveReason(move: { reason_code: BookingCancelReasonCode | null; reason_text: string | null }):
    { kind: 'text'; text: string } | { kind: 'code'; code: BookingCancelReasonCode } | null {
    if (!move.reason_code || move.reason_code === 'client_asked') return null;
    if (move.reason_code !== 'other') return { kind: 'code', code: move.reason_code };
    return move.reason_text ? { kind: 'text', text: move.reason_text } : null;
}

/** The channel worth telling; the cabinet and the client's own screens go without saying. */
export function bookingEventVia(event: Pick<BookingHistoryEventDto, 'via'>): 'whatsapp' | 'queue' | 'shift' | 'desk' | null {
    return event.via === 'whatsapp' || event.via === 'queue' || event.via === 'shift' || event.via === 'desk' ? event.via : null;
}

/** The server's CLIENT_NOTICE of 20261231220000: closer than this a changed time is told by the salon itself. */
const MOVE_NOTICE_MS = 2 * 60 * 60_000;

/** Whether the salon must tell the client before this move: no message reaches them, or not in time to read it. */
export function bookingMoveNeedsCall(options: { start_at: string; client_reachable: boolean }, newStart: string | null, now: Date = new Date()): boolean {
    if (!options.client_reachable) return true;
    if (!newStart || Date.parse(newStart) === Date.parse(options.start_at)) return false;
    return Math.min(Date.parse(newStart), Date.parse(options.start_at)) - now.getTime() < MOVE_NOTICE_MS;
}
