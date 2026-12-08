/*
 * Free-time counts for the ribbon of «Перенести запись» (direction C §5.6): package S
 * `GET /api/public/availability/days` for the booking's branch, services and master — the same hook
 * and cache as «Время» (useDayCounts, no Authorization header). The details answer carries no service
 * ids, so they are read from the client's own booking (RLS «Clients can view own booking_services»).
 * Counts are an enhancement: when the ids or S fail the ribbon has no bars and days come from the
 * master's work schedule, as before; rescheduling is never blocked.
 */

import { useQuery } from '@tanstack/react-query';

import { supabase } from '../../lib/supabase';
import type { RescheduleTarget } from '../../lib/bookingReschedule';
import { TIME_STEP_DAYS, type DayCounts } from '../booking/timeStepModel';
import { useDayCounts } from '../booking/useDayCounts';

type BookingServicesRow = {
    service_id?: unknown;
    booking_services?: { service_id?: unknown; order_index?: unknown }[] | null;
} | null;

/** The booking's services in visit order (booking_services), else its single service_id. */
export function bookingServiceIdsOf(row: BookingServicesRow): string[] {
    if (!row) return [];
    const items = Array.isArray(row.booking_services) ? [...row.booking_services] : [];
    items.sort((a, b) => (Number(a?.order_index) || 0) - (Number(b?.order_index) || 0));
    const ids = items.map((item) => item?.service_id).filter((id): id is string => typeof id === 'string' && id.length > 0);
    if (ids.length === 0 && typeof row.service_id === 'string' && row.service_id) ids.push(row.service_id);
    return [...new Set(ids)];
}

export async function loadBookingServiceIds(bookingId: string): Promise<string[]> {
    const { data, error } = await supabase
        .from('bookings')
        .select('service_id, booking_services(service_id, order_index)')
        .eq('id', bookingId)
        .maybeSingle();
    if (error) throw error;
    return bookingServiceIdsOf(data as BookingServicesRow);
}

export const bookingServiceIdsKey = (bookingId: string | null | undefined) => ['booking-service-ids', bookingId ?? null] as const;

/** The booking's service ids; also used by «Повторить запись» to tick them on the salon page. */
export function useBookingServiceIds(bookingId: string | null | undefined, enabled = true) {
    return useQuery({
        queryKey: bookingServiceIdsKey(bookingId),
        queryFn: () => loadBookingServiceIds(bookingId!),
        enabled: !!bookingId && enabled,
        staleTime: 5 * 60_000,
        retry: false,
    });
}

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
export function useRescheduleDayCounts({ bookingId, target, from, enabled }: {
    bookingId: string;
    target: RescheduleTarget;
    /** Today in the business zone (the first day of the sheet). */
    from: string;
    enabled: boolean;
}): { counts: DayCounts | null; isLoading: boolean } {
    const ids = useBookingServiceIds(bookingId, enabled);
    const serviceIds = ids.data ?? [];
    const counts = useDayCounts(enabled && serviceIds.length > 0
        ? { branchId: target.branchId, serviceIds, staffId: target.staffId, from, days: TIME_STEP_DAYS }
        : null);
    return {
        counts: counts.counts,
        isLoading: enabled && (ids.isLoading || counts.isLoading),
    };
}
