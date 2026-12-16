import type { CancelReason } from '@core-domain/booking';
import type { BookingMoveOptionsDto } from '@shared-client/types';

import { apiRequest } from './api';
import { acknowledgeBookingRequest, getBookingRequestKey } from './bookingRequest';
import { getApiErrorStatus } from './errors';
import { supabase } from './supabase';

/** The business moves a booking (docs/BOOKING_CANCELLATION.md), through the website's routes. */
export const bookingMoveKey = (bookingId: string, day: string) => ['booking-move', bookingId, day] as const;

export async function fetchBookingMoveOptions(bookingId: string, day: string): Promise<BookingMoveOptionsDto> {
    const response = await apiRequest<{ ok?: boolean; data?: BookingMoveOptionsDto }>(`/api/bookings/${encodeURIComponent(bookingId)}/move?day=${day}`);
    if (!response?.ok || !response.data || !Array.isArray(response.data.staff)) throw new Error('Unexpected booking move response');
    return response.data;
}

export type BookingMoveRequest = CancelReason & { start_at: string; staff_id: string; cancel_request_id?: string; client_told?: boolean };

/** The key is stored first: a lost answer is asked for again with the same key, so the booking never moves twice. */
export async function moveBooking(bookingId: string, body: BookingMoveRequest): Promise<void> {
    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user?.id ?? '';
    const input = { kind: 'business-move', booking_id: bookingId, ...body };
    const requestId = await getBookingRequestKey(userId, input);
    const settle = () => acknowledgeBookingRequest(userId, input, requestId).catch(() => undefined);
    try {
        const response = await apiRequest<{ ok?: boolean; data?: { moved?: boolean } }>(`/api/bookings/${encodeURIComponent(bookingId)}/move`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestId },
            body: JSON.stringify(body),
        });
        if (response?.data?.moved !== true) throw new Error('Move result is unavailable');
    } catch (error) {
        // A definite refusal ends this attempt; an unknown outcome keeps the key for a retry.
        const status = getApiErrorStatus(error);
        if (status !== undefined && status >= 400 && status < 500) await settle();
        throw error;
    }
    await settle();
}
