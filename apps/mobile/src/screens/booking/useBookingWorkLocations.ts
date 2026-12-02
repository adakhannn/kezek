import { addDays } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { useQuery } from '@tanstack/react-query';

import { fetchPublicWorkLocations, publicWorkLocationsKey, usePublicWorkLocations, type WorkLocationsAnswer } from '../../lib/workingDays';
import type { WorkLocation } from './bookingSelection';
import { DATE_COUNT } from './useBookingStep4Dates';

/** The booking days (the dates of step 4) as the business calendar's first and last date. */
export function bookingWindow(timeZone?: string | null, now: Date = new Date()): { from: string; to: string } {
    const tz = resolveBusinessTimeZone(timeZone);
    return {
        from: formatInTimeZone(now, tz, 'yyyy-MM-dd'),
        to: formatInTimeZone(addDays(now, DATE_COUNT - 1), tz, 'yyyy-MM-dd'),
    };
}

/**
 * Where masters work on the booking days, as the website reads them (useTemporaryTransfers → GET
 * /api/public/work-locations). Masters at another branch than their home one are offered there (C5).
 */
export function useBookingWorkLocations(bizId: string | null | undefined, timeZone?: string | null) {
    const { from, to } = bookingWindow(timeZone);
    return useQuery<WorkLocationsAnswer, Error, WorkLocation[]>({
        queryKey: publicWorkLocationsKey(bizId, from, to),
        queryFn: () => fetchPublicWorkLocations(bizId as string, from, to),
        select: (answer) => answer.rows,
        enabled: !!bizId,
        staleTime: 60_000,
    });
}

/** The same read with its completeness: which booking days are days off (lib/workingDays). */
export function useBookingWorkLocationsAnswer(bizId: string | null | undefined, timeZone?: string | null) {
    const { from, to } = bookingWindow(timeZone);
    return usePublicWorkLocations(bizId, from, to);
}
