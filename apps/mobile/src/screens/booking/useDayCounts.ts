/*
 * Free-time counts per day for the ribbon of «Время» (direction C §3.6): package S
 * `GET /api/public/availability/days` for the chosen branch, services and master («Любой мастер» =
 * no `staff`). Called without the Authorization header, like home and the salon page, so the CDN
 * answer is shared (docs/api/BOOKING_AND_CATALOG.md). Counts are an enhancement: when S fails the
 * ribbon has no bars and the days come from the work schedule; booking is never blocked.
 */

import { useMemo } from 'react';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { dayCountWindows } from '@shared-client/availability';
import { readClosedDay } from '@shared-client/branchClosures';

import { apiRequest } from '../../lib/api';
import type { DayCount, DayCounts } from './timeStepModel';

/** S4 caches 30 s at the CDN; the app keeps the answer as long. */
export const DAY_COUNTS_STALE_MS = 30_000;

type DaysAnswer = {
    branchId?: string;
    tz?: string;
    days?: { day?: unknown; state?: unknown; count?: unknown; window?: unknown; closure?: unknown }[];
};

export type DayCountsInput = {
    branchId: string;
    serviceIds: readonly string[];
    /** A master's id; null = «Любой мастер». */
    staffId: string | null;
    /** The first day, YYYY-MM-DD in the business zone (today). */
    from: string;
    days: number;
};

export function dayCountsPath({ branchId, serviceIds, staffId, from, days }: DayCountsInput): string {
    const params = new URLSearchParams();
    params.set('branch', branchId);
    // Sorted, so the same choice in another order is one CDN key.
    for (const id of [...serviceIds].sort()) params.append('service', id);
    if (staffId) params.set('staff', staffId);
    params.set('from', from);
    params.set('days', String(days));
    return `/public/availability/days?${params.toString()}`;
}

const STATES = new Set(['open', 'full', 'off']);

/** The answer as a map by day; malformed days are left out (the ribbon treats them as unknown). */
export function parseDayCounts(payload: unknown): Map<string, DayCount> {
    const envelope = payload as { data?: DaysAnswer } | DaysAnswer | null;
    const answer = envelope && typeof envelope === 'object' && 'data' in envelope ? envelope.data : (envelope as DaysAnswer | null);
    if (!answer || !Array.isArray(answer.days)) throw new Error('Day counts unavailable');
    const result = new Map<string, DayCount>();
    for (const item of answer.days) {
        if (typeof item?.day !== 'string' || typeof item.state !== 'string' || !STATES.has(item.state)) continue;
        const window = item.window as { start?: unknown; end?: unknown } | null | undefined;
        const closure = item.state === 'off' ? readClosedDay(item.closure) : null;
        result.set(item.day, {
            state: item.state as DayCount['state'],
            count: typeof item.count === 'number' && item.count > 0 ? item.count : 0,
            window: window && typeof window.start === 'string' && typeof window.end === 'string'
                ? { start: window.start, end: window.end }
                : null,
            ...(closure ? { closure } : {}),
        });
    }
    return result;
}

export function dayCountsKey(input: DayCountsInput) {
    return ['day-counts', input.branchId, [...input.serviceIds].sort().join(','), input.staffId ?? '', input.from, input.days] as const;
}

/** The days of every window; the first two weeks are the answer, a later window that failed just has no bars. */
const joinWindows = (asked: string | null) => (results: UseQueryResult<DayCounts>[]) => {
    const first = results[0];
    return {
        asked,
        counts: first?.data ? new Map(results.flatMap((result) => [...(result.data ?? [])])) as DayCounts : null,
        isLoading: results.some((result) => result.isLoading),
        isError: !!first && first.isError && !first.data,
    };
};

/** Null input = nothing to ask yet (services or branch not known). A longer ribbon is asked in windows of two weeks. */
export function useDayCounts(input: DayCountsInput | null) {
    const question = input ? JSON.stringify([input.branchId, [...input.serviceIds].sort(), input.staffId, input.from, input.days]) : null;
    // A new function for a new question: with the same one react-query gives the joined answer of the former question once more.
    const combine = useMemo(() => joinWindows(question), [question]);
    const { asked, ...answer } = useQueries({
        queries: (input ? dayCountWindows(input.from, input.days) : []).map((window) => {
            const asks = { ...input!, ...window };
            return {
                queryKey: dayCountsKey(asks),
                queryFn: async () => parseDayCounts(await apiRequest<unknown>(dayCountsPath(asks), { skipAuth: true })) as DayCounts,
                staleTime: DAY_COUNTS_STALE_MS,
                // A failure just hides the bars; no silent retries behind it.
                retry: false,
            };
        }),
        combine,
    });
    return {
        ...answer,
        isLoading: asked !== question || answer.isLoading,
    };
}
