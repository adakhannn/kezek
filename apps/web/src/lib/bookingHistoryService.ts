import { cancelledBy, isCancelReasonCode } from '@core-domain/booking';
import type { BookingCancellationDto, BookingCancelReasonCode, BookingHistoryActionsDto, BookingHistoryDto, BookingHistoryEventDto, BookingHistoryRequestDto } from '@shared-client/types';

/**
 * The booking history of 20261231160000 (docs/BOOKING_CANCELLATION.md), read with the service role:
 * booking_cancellation for the messages and for whoever may open the booking, booking_history for the team (the SQL
 * checks the reader). The typed reason never goes to a log.
 */

type HistoryRpcPort = {
    rpc(name: 'booking_cancellation', args: { p_booking_id: string }): PromiseLike<{ data: unknown; error: unknown }>;
    rpc(name: 'booking_history', args: { p_booking_id: string; p_actor_id: string }): PromiseLike<{ data: unknown; error: unknown }>;
};

/** The cancellation with its author: for the team's messages only. */
export type BookingCancellation = BookingCancellationDto & {
    actorId: string | null;
    actorRole: BookingHistoryEventDto['actor_role'];
    actorName: string | null;
    via: BookingHistoryEventDto['via'];
    bizSlug: string | null;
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
    };
}

/** What a client may know: the side and the reason, never who in the salon. */
export function publicCancellation(cancellation: BookingCancellation | null): BookingCancellationDto | null {
    return cancellation && { by: cancellation.by, reason_code: cancellation.reason_code, reason_text: cancellation.reason_text };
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
    // Both absent on a database without 20261231200000: no buttons then.
    const actions = record(row.actions);
    const request = record(row.request);
    return {
        created_at: row.created_at,
        events: (Array.isArray(row.events) ? row.events : []) as BookingHistoryEventDto[],
        request: request as BookingHistoryRequestDto | null,
        actions: actions && Object.fromEntries((['can_cancel', 'can_request', 'can_withdraw', 'can_decide'] as const)
            .map((key) => [key, actions[key] === true])) as BookingHistoryActionsDto | null,
    };
}
