/**
 * Pure rules of «Перенести запись» on the website (direction C §5.6, M5 deviations 1–6): which day the
 * sheet opens on once package S4 counts are known and which later day «Ближайшее: …» offers. The same
 * rules as the app (apps/mobile/src/screens/bookingDetails/useRescheduleDayCounts.ts); the website has
 * no master's work schedule here, so a day S does not cover (days 15–30) counts as possible.
 */
import type { DayCounts, DayCountsInput } from '@/app/b/[slug]/flow/timeStepModel';
import { TIME_STEP_DAYS } from '@/app/b/[slug]/flow/timeStepModel';

/** The booking's own day when it is in the sheet's range, else the first day (today). */
export function rescheduleBaseDay(days: readonly string[], bookingDay: string): string {
    return days.includes(bookingDay) ? bookingDay : days[0];
}

/**
 * The day the sheet opens on: the base day when S says it has free time (or S does not cover it);
 * else the first later day that is not known to be closed. Without counts: the base day.
 */
export function rescheduleOpeningDay(days: readonly string[], base: string, counts: DayCounts | null): string {
    if (!counts || counts.size === 0) return base;
    const candidate = (day: string) => {
        const entry = counts.get(day);
        return entry ? entry.state === 'open' : true;
    };
    if (candidate(base)) return base;
    return days.find((day) => day > base && candidate(day)) ?? base;
}

/** «Ближайшее: …» under an empty day: the next day S says has free time; without counts no guess. */
export function rescheduleNearestDay(days: readonly string[], from: string, counts: DayCounts | null): string | null {
    if (!counts) return null;
    return days.find((day) => day > from && counts.get(day)?.state === 'open') ?? null;
}

/**
 * The S4 request of the booking's branch, master and services from today for 14 days; null (no
 * request, no bars) without service ids.
 */
export function rescheduleCountsInput(
    booking: { branchId: string; staffId: string },
    serviceIds: readonly string[],
    today: string,
): DayCountsInput | null {
    const ids = [...new Set(serviceIds.filter(Boolean))].sort();
    if (ids.length === 0) return null;
    return { branchId: booking.branchId, serviceIds: ids, staffId: booking.staffId, from: today, days: TIME_STEP_DAYS };
}
