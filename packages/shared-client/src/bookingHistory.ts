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
 * The reason line of a cancellation or of a master's «Не смогу принять», or null when none is due: a client or the system gives none, and the live queue
 * has its own words. «Not stated»: an app of before the change, or a typed reason erased with the client's data.
 */
export function bookingEventReason(
    event: Pick<BookingHistoryEventDto, 'kind' | 'actor_role' | 'via' | 'reason_code' | 'reason_text'>,
): BookingEventReason | null {
    if (event.kind !== 'cancelled' && event.kind !== 'cancel_requested') return null;
    if (event.reason_code && event.reason_code !== 'other') return { kind: 'code', code: event.reason_code };
    if (event.reason_code === 'other') return event.reason_text ? { kind: 'text', text: event.reason_text } : { kind: 'not_stated' };
    const team = event.actor_role !== 'client' && event.actor_role !== 'system';
    return team && event.via !== 'queue' ? { kind: 'not_stated' } : null;
}

/** The channel worth telling; the cabinet and the client's own screens go without saying. */
export function bookingEventVia(event: Pick<BookingHistoryEventDto, 'via'>): 'whatsapp' | 'queue' | 'shift' | null {
    return event.via === 'whatsapp' || event.via === 'queue' || event.via === 'shift' ? event.via : null;
}
