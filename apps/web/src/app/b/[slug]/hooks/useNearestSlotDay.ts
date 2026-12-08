'use client';

import { BOOKING_MIN_LEAD_MIN, filterSlotsByContext, type Slot as ScheduleSlot } from '@core-domain/schedule';
import { useEffect, useRef, useState } from 'react';

import { logWarn } from '@/lib/log';
import { supabase } from '@/lib/supabaseClient';

/** «Записаться снова» looks this many days ahead (today included) for the master's first free time. */
export const REBOOK_SEARCH_DAYS = 14;
const PARALLEL_DAYS = 4;

export type NearestSlotDayStatus = 'idle' | 'searching' | 'found' | 'none';

/** `count` calendar days from `fromDay` (YYYY-MM-DD), never past `maxDay`. */
export function rebookSearchDays(fromDay: string, maxDay: string, count = REBOOK_SEARCH_DAYS): string[] {
    const days: string[] = [];
    const start = Date.parse(`${fromDay}T00:00:00Z`);
    if (!Number.isFinite(start)) return days;
    for (let i = 0; i < count; i += 1) {
        const day = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
        if (maxDay && day > maxDay) break;
        days.push(day);
    }
    return days;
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

/** Whether one master has free time on a day, with the same slot functions and filters as the time step. */
function freeDayProbe({ bizId, branchId, staffId, serviceIds, totalDurationMin }: {
    bizId: string; branchId: string; staffId: string; serviceIds: string[]; totalDurationMin: number;
}) {
    const complex = serviceIds.length > 1;
    return async (day: string) => {
        const { data, error } = complex
            ? await supabase.rpc('get_free_slots_complex_day_v1', {
                p_biz_id: bizId, p_branch_id: null, p_staff_id: staffId,
                p_day: day, p_duration_min: totalDurationMin, p_step_min: 15, p_per_staff: 400,
            })
            : await supabase.rpc('get_free_slots_service_day_v2', {
                p_biz_id: bizId, p_service_id: serviceIds[0], p_day: day, p_per_staff: 400, p_step_min: 15,
                p_staff_id: staffId,
            });
        // A day the master cannot be booked (no schedule, another branch) is simply skipped.
        if (error) return false;
        const slots = filterSlotsByContext((data ?? []) as ScheduleSlot[], {
            staffId, branchId, targetBranchId: branchId, isTemporaryTransfer: false,
            minStart: new Date(Date.now() + BOOKING_MIN_LEAD_MIN * 60_000),
        });
        return slots.length > 0;
    };
}

type Params = {
    enabled: boolean;
    bizId: string;
    branchId: string;
    staffId: string;
    serviceIds: string[];
    /** Total duration of a multi-service visit (minutes); ignored for one service. */
    totalDurationMin: number;
    fromDay: string;
    maxDay: string;
};

/**
 * Finds the nearest day with free time of one master at the branch, with the same slot functions and
 * filters as the time step (useSlotsLoader). It only reads; the time step then loads that day as usual.
 * Runs once per enabled session: a later change of day or master by the client is never overridden.
 */
export function useNearestSlotDay({ enabled, bizId, branchId, staffId, serviceIds, totalDurationMin, fromDay, maxDay }: Params) {
    // Only the answer is state; «searching» is derived, so nothing is set synchronously in an effect.
    const [result, setResult] = useState<{ day: string | null } | null>(null);
    // A ref, not state: starting the search must not re-run (and cancel) the effect that started it.
    const startedRef = useRef(false);
    const aliveRef = useRef(true);
    useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);
    const serviceKey = serviceIds.join(',');
    const canStart = enabled && !!bizId && !!branchId && !!staffId && staffId !== 'any' && !!serviceKey && !!fromDay;

    useEffect(() => {
        if (!canStart || startedRef.current) return;
        startedRef.current = true;
        const cancelled = () => !aliveRef.current;
        const probe = freeDayProbe({ bizId, branchId, staffId, serviceIds: serviceKey.split(','), totalDurationMin });

        void findNearestSlotDay(rebookSearchDays(fromDay, maxDay), probe, cancelled)
            .then((day) => {
                if (!cancelled()) setResult({ day });
            })
            .catch((error) => {
                logWarn('Booking', 'Nearest free day search failed', error);
                if (!cancelled()) setResult({ day: null });
            });
        // startedRef: inputs are read once, when the search starts; later changes are the client's own.
    }, [canStart, bizId, branchId, staffId, serviceKey, totalDurationMin, fromDay, maxDay]);

    const status: NearestSlotDayStatus = result ? (result.day ? 'found' : 'none') : canStart ? 'searching' : 'idle';
    return { status, day: result?.day ?? null };
}

/**
 * «Ближайшее» under an empty day of the time step: the next day with free time of one master after
 * `fromDay`. Unlike useNearestSlotDay it searches again when the day, master or services change.
 */
export function useNearestFreeDayAfter({ enabled, bizId, branchId, staffId, serviceIds, totalDurationMin, fromDay, maxDay }: Params) {
    const serviceKey = serviceIds.join(',');
    const canStart = enabled && !!bizId && !!branchId && !!staffId && staffId !== 'any' && !!serviceKey && !!fromDay;
    const key = JSON.stringify([bizId, branchId, staffId, serviceKey, totalDurationMin, fromDay, maxDay]);
    const [result, setResult] = useState<{ key: string; day: string | null } | null>(null);

    useEffect(() => {
        if (!canStart) return;
        let cancelled = false;
        const probe = freeDayProbe({ bizId, branchId, staffId, serviceIds: serviceKey.split(','), totalDurationMin });
        void findNearestSlotDay(rebookSearchDays(fromDay, maxDay), probe, () => cancelled)
            .then((day) => {
                if (!cancelled) setResult({ key, day });
            })
            .catch((error) => {
                logWarn('Booking', 'Nearest free day search failed', error);
                if (!cancelled) setResult({ key, day: null });
            });
        return () => {
            cancelled = true;
        };
    }, [canStart, key, bizId, branchId, staffId, serviceKey, totalDurationMin, fromDay, maxDay]);

    const current = canStart && result?.key === key ? result : null;
    const status: NearestSlotDayStatus = current ? (current.day ? 'found' : 'none') : canStart ? 'searching' : 'idle';
    return { status, day: current?.day ?? null };
}
