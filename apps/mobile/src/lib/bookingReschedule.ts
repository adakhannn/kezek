import { BOOKING_HORIZON_DAYS } from '@core-domain/booking';
import { loadMoveSlots, type FreeSlot } from '@shared-client/slots';
import { formatInTimeZone } from 'date-fns-tz';

import { apiRequest } from './api';
import { acknowledgeBookingRequest, getBookingRequestKey } from './bookingRequest';
import { supabase } from './supabase';

export type RescheduleTarget = {
    bookingId: string;
    bizId: string;
    branchId: string;
    staffId: string;
    startAt: string;
    endAt: string;
};

/** The booked duration in minutes: the reschedule command keeps end_at - start_at. */
export function bookedDurationMin(target: Pick<RescheduleTarget, 'startAt' | 'endAt'>): number {
    return Math.max(1, Math.round((Date.parse(target.endAt) - Date.parse(target.startAt)) / 60_000));
}

/** The next `count` days of the business calendar, as yyyy-MM-dd. */
export function rescheduleDays(timeZone: string, count = BOOKING_HORIZON_DAYS + 1, now: Date = new Date()): string[] {
    return Array.from({ length: count }, (_, index) =>
        formatInTimeZone(new Date(now.getTime() + index * 86_400_000), timeZone, 'yyyy-MM-dd'));
}

/** Free starts of one day for the booking: same master, branch and length; its own time does not stand in the way. */
export function loadRescheduleSlots(target: RescheduleTarget, day: string, now: Date = new Date()): Promise<FreeSlot[]> {
    return loadMoveSlots(supabase, {
        id: target.bookingId, staffId: target.staffId, branchId: target.branchId, durationMin: bookedDurationMin(target),
    }, day, now);
}

type RescheduleResponse = { ok?: boolean; data?: { start_at?: string; end_at?: string; rescheduled?: boolean } };

/**
 * POST /api/bookings/[id]/reschedule (Bearer) with an Idempotency-Key bound to the account and the
 * new start: a lost response is retried with the same key and answered from the server receipt.
 */
export async function rescheduleBookingRequest(userId: string, bookingId: string, startAt: string) {
    const input = { kind: 'reschedule', booking_id: bookingId, start_at: startAt };
    const requestId = await getBookingRequestKey(userId, input);
    const response = await apiRequest<RescheduleResponse>(`/api/bookings/${bookingId}/reschedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestId },
        body: JSON.stringify({ start_at: startAt }),
    });
    if (response?.data?.rescheduled !== true) throw new Error('Reschedule result is unavailable');
    try { await acknowledgeBookingRequest(userId, input, requestId); } catch { /* Keep the replay identity. */ }
    return { startAt: response.data.start_at ?? startAt, endAt: response.data.end_at ?? null };
}

/**
 * The day the reschedule picker opens on: the booking's own day when it is offered and worked,
 * else the next working day after it, else the first working day; without working-day data the
 * booking's day when offered, else the first day.
 */
export function rescheduleInitialDay(days: readonly string[], bookingDay: string, workingDays: ReadonlySet<string> | null): string {
    const works = (day: string) => !workingDays || workingDays.has(day);
    if (days.includes(bookingDay) && works(bookingDay)) return bookingDay;
    return days.find((day) => day >= bookingDay && works(day)) ?? days.find(works) ?? days[0];
}
