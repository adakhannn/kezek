/*
 * Free-time counts for the ribbon of «Перенести запись» (direction C §5.6): package S
 * `GET /api/public/availability/days` for the booking's branch, services and master — the same hook
 * and cache as «Время» (useDayCounts, no Authorization header). The service ids come from the details
 * answer (`service_ids`, W5). Counts are an enhancement: when the ids are absent or S fails the
 * ribbon has no bars and days come from the master's work schedule; rescheduling is never blocked.
 */

import type { RescheduleTarget } from '../../lib/bookingReschedule';
import { TIME_STEP_DAYS, type DayCounts } from '../booking/timeStepModel';
import { useDayCounts } from '../booking/useDayCounts';

/**
 * The day the sheet opens on once counts are known: the booking's day (or the next working day,
 * `rescheduleInitialDay`) when S says it has free time; else the first later day that is not known
 * to be closed — S open within its 14 days, a working day after them. Without counts: `base`.
 */
export function rescheduleOpeningDay(
    days: readonly string[],
    base: string,
    counts: DayCounts | null,
    isWorkingDay: (day: string) => boolean,
): string {
    if (!counts || counts.size === 0) return base;
    const candidate = (day: string) => {
        const entry = counts.get(day);
        return entry ? entry.state === 'open' : isWorkingDay(day);
    };
    if (candidate(base)) return base;
    return days.find((day) => day > base && candidate(day)) ?? base;
}

/**
 * «Ближайшее: …» under an empty day: the next day S says has free time, else null (without counts
 * the sheet does not guess).
 */
export function rescheduleNearestDay(days: readonly string[], from: string, counts: DayCounts | null): string | null {
    if (!counts) return null;
    return days.find((day) => day > from && counts.get(day)?.state === 'open') ?? null;
}

/** S4 counts of the booking's master, branch and services for the first 14 days of the sheet. */
export function useRescheduleDayCounts({ serviceIds, target, from, enabled }: {
    /** The booking's `service_ids` from the details answer (absent from older servers: no counts). */
    serviceIds: readonly string[] | null | undefined;
    target: RescheduleTarget;
    /** Today in the business zone (the first day of the sheet). */
    from: string;
    enabled: boolean;
}): { counts: DayCounts | null; isLoading: boolean } {
    const ids = serviceIds ?? [];
    const counts = useDayCounts(enabled && ids.length > 0
        ? { branchId: target.branchId, serviceIds: ids, staffId: target.staffId, from, days: TIME_STEP_DAYS }
        : null);
    return {
        counts: counts.counts,
        isLoading: enabled && counts.isLoading,
    };
}
