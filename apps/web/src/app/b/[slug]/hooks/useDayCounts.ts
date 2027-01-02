'use client';

import { dayCountWindows } from '@shared-client/availability';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';

import { dayCountsUrl, parseDayCounts, type DayCounts, type DayCountsInput } from '../flow/timeStepModel';

/** S4 caches 30 s at the CDN; the page keeps the answer as long. */
export const DAY_COUNTS_STALE_MS = 30_000;
const DAY_COUNTS_TIMEOUT_MS = 10_000;

async function readDayCounts(input: DayCountsInput, signal?: AbortSignal): Promise<DayCounts> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DAY_COUNTS_TIMEOUT_MS);
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort);
    try {
        const response = await fetch(dayCountsUrl(input), { credentials: 'omit', signal: controller.signal });
        if (!response.ok) throw new Error(`Day counts ${response.status}`);
        return parseDayCounts(await response.json());
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
    }
}

/** The days of every window; the first two weeks are the answer, a later window that failed just has no bars. */
const joinWindows = (asked: string | null) => (results: UseQueryResult<DayCounts>[]) => {
    const first = results[0];
    return {
        asked,
        counts: first?.data ? new Map(results.flatMap((result) => [...(result.data ?? [])])) as DayCounts : null,
        loading: results.some((result) => result.isLoading),
        failed: !!first && first.isError && !first.data,
    };
};

/**
 * Free-time counts per day for the ribbon of «Время» (direction C §3.6): package S
 * `GET /api/public/availability/days` for the chosen branch, services and master («Любой мастер» = no
 * `staff`). Sent without cookies (`credentials: 'omit'`), like home and the salon page, so the CDN answer
 * is shared and never depends on the viewer. Counts are an enhancement: on a failure the ribbon has no
 * bars and the days come from the work schedule; booking is never blocked. Null input = nothing to ask.
 * A ribbon longer than two weeks is asked in windows of two weeks.
 */
export function useDayCounts(input: DayCountsInput | null) {
    const question = input ? JSON.stringify([input.branchId, [...input.serviceIds].sort(), input.staffId, input.from, input.days]) : null;
    // A new function for a new question: with the same one react-query gives the joined answer of the former question once more.
    const combine = useMemo(() => joinWindows(question), [question]);
    const { asked, ...answer } = useQueries({
        queries: (input ? dayCountWindows(input.from, input.days) : []).map((window) => {
            const asks = { ...(input as DayCountsInput), ...window };
            return {
                queryKey: ['day-counts', asks.branchId, [...asks.serviceIds].sort().join(','), asks.staffId ?? '', asks.from, asks.days],
                queryFn: ({ signal }: { signal: AbortSignal }) => readDayCounts(asks, signal),
                staleTime: DAY_COUNTS_STALE_MS,
                // A failure just hides the bars; no silent retries behind it.
                retry: false,
                refetchOnWindowFocus: false,
            };
        }),
        combine,
    });
    return {
        ...answer,
        loading: asked !== question || answer.loading,
        /** Identifies the answer the ribbon opened on (a new choice = a new key). */
        key: input ? JSON.stringify([input.branchId, [...input.serviceIds].sort(), input.staffId, input.from]) : null,
    };
}
