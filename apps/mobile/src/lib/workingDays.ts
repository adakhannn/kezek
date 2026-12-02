import { useQuery } from '@tanstack/react-query';

import { apiRequest } from './api';

/** Where a master works on a day (GET /api/public/work-locations). */
export type WorkLocationRow = { staff_id: string; branch_id: string; date_on: string };

/**
 * The answer of the public work-locations read. `complete` (the server's availabilityComplete)
 * means the rows are every working day of every master (explicit scheduling): a day without a row
 * is a day off. Otherwise the rows are only the day-specific transfers and say nothing about days off.
 */
export type WorkLocationsAnswer = { rows: WorkLocationRow[]; complete: boolean };

type WorkLocationsResponse = { ok?: boolean; data?: unknown; availabilityComplete?: unknown };

function isWorkLocation(value: unknown): value is WorkLocationRow {
    const row = value as Partial<WorkLocationRow> | null;
    return !!row && typeof row.staff_id === 'string' && typeof row.branch_id === 'string' && typeof row.date_on === 'string';
}

/** The website's public read of where masters work in [from, to] (business dates). */
export async function fetchPublicWorkLocations(bizId: string, from: string, to: string): Promise<WorkLocationsAnswer> {
    const query = `bizId=${encodeURIComponent(bizId)}&from=${from}&to=${to}`;
    const response = await apiRequest<WorkLocationsResponse>(`/api/public/work-locations?${query}`, { method: 'GET' });
    if (!response || response.ok !== true || !Array.isArray(response.data)) {
        throw new Error('Invalid work-location response');
    }
    return { rows: response.data.filter(isWorkLocation), complete: response.availabilityComplete === true };
}

export const publicWorkLocationsKey = (bizId: string | null | undefined, from: string, to: string) =>
    ['booking-work-locations', bizId, from, to] as const;

/**
 * The days of `dates` on which one of `staffIds` (all masters when null) works at `branchId`, or
 * null when that is unknown (the answer is not complete, or not loaded): then no day is marked.
 */
export function workingDaysOf(
    answer: WorkLocationsAnswer | undefined,
    { branchId, staffIds }: { branchId: string | null | undefined; staffIds: readonly string[] | null },
): Set<string> | null {
    if (!answer?.complete || !branchId) return null;
    const staff = staffIds ? new Set(staffIds) : null;
    return new Set(answer.rows
        .filter((row) => row.branch_id === branchId && (!staff || staff.has(row.staff_id)))
        .map((row) => row.date_on));
}

/** The public work-locations of a business for [from, to], shared by every booking screen. */
export function usePublicWorkLocations(bizId: string | null | undefined, from: string, to: string) {
    return useQuery<WorkLocationsAnswer>({
        queryKey: publicWorkLocationsKey(bizId, from, to),
        queryFn: () => fetchPublicWorkLocations(bizId as string, from, to),
        enabled: !!bizId,
        staleTime: 60_000,
    });
}
