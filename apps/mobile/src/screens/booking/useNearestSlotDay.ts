import { useEffect, useRef, useState } from 'react';
import { addMinutes } from 'date-fns';
import { BOOKING_MIN_LEAD_MIN, filterSlotsByContext, type Slot as ScheduleSlot } from '@core-domain/schedule';

import { logWarn } from '../../lib/log';
import { supabase } from '../../lib/supabase';
import { ANY_STAFF } from './bookingSelection';

/** «Записаться снова» looks this many days ahead (today included) for the master's first free time, as the website. */
export const REBOOK_SEARCH_DAYS = 14;
const PARALLEL_DAYS = 4;

export type NearestSlotDayStatus = 'idle' | 'searching' | 'found' | 'none';

/** `count` calendar days from `fromDay` (YYYY-MM-DD). */
export function rebookSearchDays(fromDay: string, count = REBOOK_SEARCH_DAYS): string[] {
    const start = Date.parse(`${fromDay}T00:00:00Z`);
    if (!Number.isFinite(start)) return [];
    return Array.from({ length: count }, (_, index) => new Date(start + index * 86_400_000).toISOString().slice(0, 10));
}

/** The first day (in order) for which `probe` answers true; days are checked a few at a time. */
export async function findNearestSlotDay(
    days: string[],
    probe: (day: string) => Promise<boolean>,
    isCancelled: () => boolean = () => false,
    parallel = PARALLEL_DAYS,
): Promise<string | null> {
    for (let i = 0; i < days.length; i += parallel) {
        if (isCancelled()) return null;
        const batch = days.slice(i, i + parallel);
        const answers = await Promise.all(batch.map((day) => probe(day).catch(() => false)));
        const index = answers.indexOf(true);
        if (index >= 0) return batch[index];
    }
    return null;
}

type Params = {
    enabled: boolean;
    bizId: string | null | undefined;
    branchId: string | null | undefined;
    staffId: string | null | undefined;
    serviceIds: string[];
    /** Total duration of a multi-service visit (minutes); ignored for one service. */
    totalDurationMin: number;
    /** Today in the business zone (YYYY-MM-DD). */
    fromDay: string;
    onResult: (day: string | null) => void;
};

/**
 * The nearest day with free time of one master at the branch (the website's useNearestSlotDay), with the
 * same slot functions and filters as the time step (useBookingStep5Slots). It only reads; once it answers,
 * `onResult` stores the day and the time step loads it as usual. Runs once per mounted step.
 */
export function useNearestSlotDay({ enabled, bizId, branchId, staffId, serviceIds, totalDurationMin, fromDay, onResult }: Params) {
    // Only the answer is state; «searching» is derived, so nothing is set synchronously in the effect.
    const [result, setResult] = useState<{ day: string | null } | null>(null);
    const startedRef = useRef(false);
    const onResultRef = useRef(onResult);
    onResultRef.current = onResult;
    const serviceKey = serviceIds.join(',');
    const complex = serviceIds.length > 1;
    const canStart = enabled && !!bizId && !!branchId && !!staffId && staffId !== ANY_STAFF && !!serviceKey && !!fromDay
        && (!complex || totalDurationMin > 0);
    const durationKey = complex ? totalDurationMin : 0;

    useEffect(() => {
        if (!canStart || startedRef.current) return;
        startedRef.current = true;
        let alive = true;
        let finished = false;
        const ids = serviceKey.split(',');

        const probe = async (day: string) => {
            const { data, error } = ids.length > 1
                ? await supabase.rpc('get_free_slots_complex_day_v1', {
                      p_biz_id: bizId,
                      p_branch_id: null,
                      p_staff_id: staffId,
                      p_day: day,
                      p_duration_min: durationKey,
                      p_step_min: 15,
                      p_per_staff: 400,
                  })
                : await supabase.rpc('get_free_slots_service_day_v2', {
                      p_biz_id: bizId,
                      p_service_id: ids[0],
                      p_staff_id: staffId,
                      p_day: day,
                      p_per_staff: 400,
                      p_step_min: 15,
                  });
            // A day the master cannot be booked (no schedule, another branch) is simply skipped.
            if (error) return false;
            const slots = filterSlotsByContext((data ?? []) as ScheduleSlot[], {
                staffId: staffId!,
                branchId: branchId!,
                targetBranchId: branchId!,
                isTemporaryTransfer: false,
                minStart: addMinutes(new Date(), BOOKING_MIN_LEAD_MIN),
            });
            return slots.length > 0;
        };

        void findNearestSlotDay(rebookSearchDays(fromDay), probe, () => !alive)
            .catch((error: unknown) => {
                logWarn('Booking', 'Nearest free day search failed', error);
                return null;
            })
            .then((day) => {
                finished = true;
                if (!alive) return;
                setResult({ day });
                onResultRef.current(day);
            });
        return () => {
            alive = false;
            // Stopped before it answered (the inputs changed, the step closed): it may start again.
            if (!finished) startedRef.current = false;
        };
        // Inputs are read once, when the search starts; later changes are the client's own.
    }, [canStart, bizId, branchId, staffId, serviceKey, durationKey, fromDay]);

    const status: NearestSlotDayStatus = result ? (result.day ? 'found' : 'none') : canStart ? 'searching' : 'idle';
    return status;
}
