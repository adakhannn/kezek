'use client';

import { useQuery } from '@tanstack/react-query';

import { dayCountsUrl, parseDayCounts, type DayCounts, type DayCountsInput } from '../flow/timeStepModel';

/** S4 caches 30 s at the CDN; the page keeps the answer as long. */
export const DAY_COUNTS_STALE_MS = 30_000;
const DAY_COUNTS_TIMEOUT_MS = 10_000;

/**
 * Free-time counts per day for the ribbon of «Время» (direction C §3.6): package S
 * `GET /api/public/availability/days` for the chosen branch, services and master («Любой мастер» = no
 * `staff`). Sent without cookies (`credentials: 'omit'`), like home and the salon page, so the CDN answer
 * is shared and never depends on the viewer. Counts are an enhancement: on a failure the ribbon has no
 * bars and the days come from the work schedule; booking is never blocked. Null input = nothing to ask.
 */
export function useDayCounts(input: DayCountsInput | null) {
    const query = useQuery<DayCounts>({
        queryKey: input
            ? ['day-counts', input.branchId, [...input.serviceIds].sort().join(','), input.staffId ?? '', input.from, input.days]
            : ['day-counts', 'off'],
        queryFn: async ({ signal }) => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), DAY_COUNTS_TIMEOUT_MS);
            const abort = () => controller.abort();
            signal?.addEventListener('abort', abort);
            try {
                const response = await fetch(dayCountsUrl(input as DayCountsInput), { credentials: 'omit', signal: controller.signal });
                if (!response.ok) throw new Error(`Day counts ${response.status}`);
                return parseDayCounts(await response.json());
            } finally {
                clearTimeout(timer);
                signal?.removeEventListener('abort', abort);
            }
        },
        enabled: !!input,
        staleTime: DAY_COUNTS_STALE_MS,
        // A failure just hides the bars; no silent retries behind it.
        retry: false,
        refetchOnWindowFocus: false,
    });
    return {
        counts: query.data ?? null,
        loading: !!input && query.isLoading,
        failed: !!input && query.isError && !query.data,
        /** Identifies the answer the ribbon opened on (a new choice = a new key). */
        key: input ? JSON.stringify([input.branchId, [...input.serviceIds].sort(), input.staffId, input.from]) : null,
    };
}
