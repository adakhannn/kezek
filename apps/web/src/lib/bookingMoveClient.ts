import type { CancelReason } from '@core-domain/booking';
import type { BookingMoveOptionsDto } from '@shared-client/types';

import { acknowledgeBookingRequest, getBookingRequestHeaders } from '@/lib/bookingRequestClient';

/** Where the booking is moved: the routes of an account, or those of the reception's shared laptop with its own way to send. */
export type BookingMoveApi = { base: string; request: typeof fetch };
const ACCOUNT: BookingMoveApi = { base: '/api/bookings', request: (input, init) => fetch(input, init) };

/** The business moves a booking (docs/BOOKING_CANCELLATION.md): the free times of a day and the move, for the browser. */
export async function loadBookingMoveOptions(bookingId: string, day: string, api: BookingMoveApi = ACCOUNT): Promise<{ options: BookingMoveOptionsDto } | { message: string | null }> {
    const response = await api.request(`${api.base}/${bookingId}/move?day=${day}`, { cache: 'no-store' });
    const json = await response.json().catch(() => null) as { ok?: boolean; data?: BookingMoveOptionsDto; message?: string } | null;
    return response.ok && json?.ok && json.data ? { options: json.data } : { message: json?.message ?? null };
}

export type BookingMoveRequest = CancelReason & { start_at: string; staff_id: string; cancel_request_id?: string; client_told?: boolean };
export type BookingMoveOutcome = { ok: true } | { ok: false; error: string; message: string | null };

/** The key is stored first: a lost answer is asked for again with the same key, so the booking never moves twice. */
export async function postBookingMove(bookingId: string, body: BookingMoveRequest, api: BookingMoveApi = ACCOUNT): Promise<BookingMoveOutcome> {
    const input = { kind: 'business-move', booking_id: bookingId, ...body };
    const headers = await getBookingRequestHeaders(input, false);
    const response = await api.request(`${api.base}/${bookingId}/move`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
    });
    const json = await response.json().catch(() => null) as { ok?: boolean; error?: string; message?: string } | null;
    // Only an unknown outcome keeps the key for a retry.
    if (response.status < 500) await acknowledgeBookingRequest(input, false, headers).catch(() => undefined);
    return response.ok && json?.ok ? { ok: true } : { ok: false, error: json?.error ?? 'unknown', message: json?.message ?? null };
}
