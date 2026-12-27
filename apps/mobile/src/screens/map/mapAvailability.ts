/*
 * Free time on the map (direction C §5.8): the nearest block of a branch on its card and list row,
 * and the violet dot on the pins of branches with a free start today. The data is package S3
 * (GET /api/public/availability, `biz` = up to 20 business ids, today), called without the
 * Authorization header like the home's plates — the map never computes free time another way.
 * Availability is an enhancement: a failed or slow answer leaves cards, rows and pins without it.
 */
import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import type { ClientAudience } from '@shared-client/audience';
import { homeToday } from '@shared-client/homePlates';

import {
    AVAILABILITY_BIZ_LIMIT,
    fetchHomeAvailability,
    nearestBlockAt,
    type AvailabilityAnswer,
    type NearestBlock,
} from '../home/homeAvailability';
import type { BranchMapItem } from './branchMapBridge';

export const MAP_AVAILABILITY_QUERY_KEY = 'map-availability';

export type BranchAvailability = {
    nearest: NearestBlock;
    /** The business has an active promotion today (S3 `hasPromotion`). */
    hasPromotion: boolean;
    /** A free start today at this branch: the pin gets the violet dot. */
    freeToday: boolean;
};

export const UNKNOWN_AVAILABILITY: BranchAvailability = { nearest: { kind: 'unknown' }, hasPromotion: false, freeToday: false };

/** The distinct business ids of the map, sorted, in requests of at most 20 (S3 `biz`). */
export function mapBusinessChunks(branches: readonly BranchMapItem[]): string[][] {
    const ids = [...new Set(branches.map((branch) => branch.businessId).filter(Boolean))].sort();
    const chunks: string[][] = [];
    for (let index = 0; index < ids.length; index += AVAILABILITY_BIZ_LIMIT) chunks.push(ids.slice(index, index + AVAILABILITY_BIZ_LIMIT));
    return chunks;
}

/**
 * The answers as one map by branch id. A branch S computed gets its own nearest start (S3 branch
 * `nearest`, which already looks ahead 14 days); a branch whose computation failed, or one beyond
 * S's cap of 5 branches per business, is missing (the caller shows nothing for it).
 */
export function branchAvailabilityMap(answers: readonly (AvailabilityAnswer | undefined)[], today: string): Map<string, BranchAvailability> {
    const byBranch = new Map<string, BranchAvailability>();
    for (const answer of answers) {
        if (!answer) continue;
        for (const business of answer.businesses) {
            for (const branch of business.branches) {
                if (branch.status !== 'ok') continue;
                const nearest = nearestBlockAt(branch.nearest?.startAt ?? null, business.tz, today);
                byBranch.set(branch.branchId, {
                    nearest,
                    // R12: the flag of this branch when the server sends it, the business flag from older servers.
                    hasPromotion: Boolean(branch.hasPromotion ?? business.hasPromotion),
                    freeToday: nearest.kind === 'time' && nearest.dayKind === 'today',
                });
            }
        }
    }
    return byBranch;
}

/** S3 for every business on the map (today, the client's audience); 60 s fresh, no retries. */
export function useMapAvailability(branches: readonly BranchMapItem[], audience: ClientAudience | null, enabled: boolean) {
    const today = homeToday();
    const chunks = useMemo(() => mapBusinessChunks(branches), [branches]);
    const results = useQueries({
        queries: chunks.map((bizIds) => ({
            queryKey: [MAP_AVAILABILITY_QUERY_KEY, today, audience ?? 'all', bizIds.join(',')],
            queryFn: () => fetchHomeAvailability({ day: today, bizIds, audience }),
            enabled,
            staleTime: 60_000,
            retry: false,
        })),
    });
    const dataKey = results.map((result) => result.dataUpdatedAt).join(',');
    return useMemo(
        () => branchAvailabilityMap(results.map((result) => result.data), today),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `results` is a new array every render; the data changes with dataUpdatedAt.
        [dataKey, today],
    );
}

/** The free-today branch ids among `branches` (the pins with the violet dot). */
export function freeTodayIds(branches: readonly BranchMapItem[], byBranch: ReadonlyMap<string, BranchAvailability>): Set<string> {
    return new Set(branches.filter((branch) => byBranch.get(branch.id)?.freeToday).map((branch) => branch.id));
}
