import { BOOKING_HORIZON_DAYS } from '@core-domain/booking';
import { formatInTimeZone } from 'date-fns-tz';

import { acknowledgeBookingRequest, getBookingRequestHeaders } from '@/lib/bookingRequestClient';

/** The next `count` days of the business calendar, as yyyy-MM-dd. */
export function rescheduleDays(timeZone: string, count = BOOKING_HORIZON_DAYS + 1, now: Date = new Date()): string[] {
    return Array.from({ length: count }, (_, index) =>
        formatInTimeZone(new Date(now.getTime() + index * 86_400_000), timeZone, 'yyyy-MM-dd'));
}

export type RescheduleOutcome =
    | { ok: true; startAt: string; endAt: string }
    | { ok: false; error: string; message: string | null };

/**
 * POST /api/bookings/[id]/reschedule with a stored Idempotency-Key: a lost response is retried
 * with the same key and answered from the receipt instead of moving the booking twice.
 */
export async function postBookingReschedule(
    bookingId: string,
    startAt: string,
    deps: { fetch?: typeof fetch; storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> } = {},
): Promise<RescheduleOutcome> {
    const input = { kind: 'reschedule', booking_id: bookingId, start_at: startAt };
    const storage = deps.storage ?? window.sessionStorage;
    const headers = await getBookingRequestHeaders(input, false, { storage });
    const response = await (deps.fetch ?? fetch)(`/api/bookings/${bookingId}/reschedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ start_at: startAt }),
    });
    const payload = await response.json().catch(() => null) as
        { ok?: boolean; data?: { start_at?: string; end_at?: string }; error?: string; message?: string } | null;
    if (response.ok && payload?.ok && payload.data?.start_at && payload.data.end_at) {
        try { await acknowledgeBookingRequest(input, false, headers, { storage }); } catch { /* Keep the replay identity. */ }
        return { ok: true, startAt: payload.data.start_at, endAt: payload.data.end_at };
    }
    // A definite refusal ends this attempt; an unknown outcome (503) keeps the key for a retry.
    if (response.status !== 503) {
        try { await acknowledgeBookingRequest(input, false, headers, { storage }); } catch { /* Keep the replay identity. */ }
    }
    return { ok: false, error: payload?.error ?? 'unknown', message: payload?.message ?? null };
}
