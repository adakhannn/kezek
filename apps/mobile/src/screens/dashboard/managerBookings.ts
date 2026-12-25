import type { CancelReason } from '@core-domain/booking';

import { apiRequest } from '../../lib/api';
import type { ManagerBooking, ManagerBookingAction, ManagerBookingsScope } from './types';

export const MANAGER_BOOKINGS_PAGE_SIZE = 30;

type PageEnvelope = {
    ok?: boolean;
    data?: ManagerBooking[];
    page?: { next_offset?: number | null };
    timezone?: string;
};

export type ManagerBookingsPage = { items: ManagerBooking[]; nextOffset: number | null; timezone: string | null };

export async function fetchManagerBookingsPage(bizId: string, scope: ManagerBookingsScope, offset: number): Promise<ManagerBookingsPage> {
    const query = `bizId=${encodeURIComponent(bizId)}&scope=${scope}&limit=${MANAGER_BOOKINGS_PAGE_SIZE}&offset=${offset}`;
    const response = await apiRequest<PageEnvelope>(`/api/mobile/manager/bookings?${query}`);
    if (!response?.ok || !Array.isArray(response.data)) throw new Error('Unexpected manager bookings response');
    return { items: response.data, nextOffset: response.page?.next_offset ?? null, timezone: response.timezone ?? null };
}

/** How many visits the Business tab shows before «Показать все». */
export const FEED_PREVIEW = 3;

/**
 * What the Business tab shows of the day before «Показать все»: `limit` visits in a row starting with the first one that is not over yet;
 * near the end of the day the last ones, so the list never gets shorter than it has to.
 */
export function feedPreview<T extends Pick<ManagerBooking, 'end_at'>>(bookings: readonly T[], now: Date, limit: number): T[] {
    const next = bookings.findIndex((booking) => new Date(booking.end_at).getTime() > now.getTime());
    const last = Math.max(0, bookings.length - limit);
    const from = next === -1 ? last : Math.min(next, last);
    return bookings.slice(from, from + limit);
}

/**
 * What the manager may do with a booking in the app (O1), the server's rules: confirm a pending
 * booking; cancel a pending or confirmed one; mark attendance (paid / no-show) once it has started.
 * Paid, no-show and cancelled bookings are final here; a wrong «Выполнено» or «Не пришёл» is corrected on the booking's card.
 */
export function availableManagerActions(booking: Pick<ManagerBooking, 'status' | 'start_at'>, now: Date): ManagerBookingAction[] {
    const open = booking.status === 'hold' || booking.status === 'confirmed';
    if (!open) return [];
    const started = new Date(booking.start_at).getTime() <= now.getTime();
    return [
        ...(booking.status === 'hold' ? ['confirm' as const] : []),
        ...(started ? ['attended' as const, 'no_show' as const] : []),
        'cancel' as const,
    ];
}

/** Runs one action through the website's Bearer-capable endpoints; a cancellation carries its reason (CancelReasonSheet). */
export async function runManagerBookingAction(bookingId: string, action: ManagerBookingAction, reason?: CancelReason): Promise<void> {
    const id = encodeURIComponent(bookingId);
    if (action === 'confirm') {
        await apiRequest(`/api/bookings/${id}/confirm`, { method: 'POST' });
    } else if (action === 'cancel') {
        await apiRequest(`/api/bookings/${id}/cancel`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(reason ?? {}),
        });
    } else {
        await apiRequest(`/api/bookings/${id}/mark-attendance`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ attended: action === 'attended' }),
        });
    }
}
