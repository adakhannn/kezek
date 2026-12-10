/*
 * Free time on the map (direction C §5.8, as the app's M6 `map/mapAvailability.ts`): the nearest block of
 * a branch on its card and list row, and the violet dot on the pins of branches with a free start today.
 * The data is package S3 (GET /api/public/availability, `biz` = up to 20 business ids, today), read in the
 * browser without cookies like the home rows, so the CDN cache serves it. Availability is an enhancement:
 * a failed or slow answer leaves cards, rows and pins without it; nothing blocks booking.
 */
import type { ClientAudience } from '@shared-client/audience';
import { useEffect, useMemo, useState } from 'react';

import { homeToday } from '@/app/_components/home/homeModel';
import type { AvailabilityResponse } from '@/lib/publicAvailability';

/** S3 accepts 1–20 business ids per request. */
export const MAP_AVAILABILITY_BIZ_LIMIT = 20;
const MAP_AVAILABILITY_TIMEOUT_MS = 10_000;
/** An answer is reused for 60 s (the CDN keeps it as long), as the app's `staleTime`. */
const MAP_AVAILABILITY_STALE_MS = 60_000;

/** The nearest free start of a branch: a time (today or later within 14 days), none in 14 days, or not known. */
export type MapNearest =
    | { kind: 'time'; startAt: string; day: string; tz: string }
    | { kind: 'none' };

export type MapBranchAvailability = {
    nearest: MapNearest;
    /** This branch has a promotion a client can get today (R12: per branch, S3 `branches[].hasPromotion`). */
    hasPromotion: boolean;
    /** A free start today at this branch: the pin gets the violet dot. */
    freeToday: boolean;
};

/** The distinct business ids of the map, sorted (a stable CDN cache key), in requests of at most 20. */
export function mapBusinessChunks(branches: readonly { businessId: string }[]): string[][] {
    const ids = [...new Set(branches.map((branch) => branch.businessId).filter(Boolean))].sort();
    const chunks: string[][] = [];
    for (let index = 0; index < ids.length; index += MAP_AVAILABILITY_BIZ_LIMIT) {
        chunks.push(ids.slice(index, index + MAP_AVAILABILITY_BIZ_LIMIT));
    }
    return chunks;
}

export function mapAvailabilityUrl(bizIds: readonly string[], day: string, audience: ClientAudience | null): string {
    const params = new URLSearchParams({ day, biz: bizIds.join(',') });
    if (audience) params.set('audience', audience);
    return `/api/public/availability?${params.toString()}`;
}

/**
 * The answers as one map by branch id. A branch S computed gets its own nearest start (the S3 branch
 * `nearest`, which already looks 14 days ahead); a branch whose computation failed, or one beyond S's
 * cap of 5 branches per business, is missing (the caller shows nothing for it).
 */
export function branchAvailabilityMap(answers: readonly (AvailabilityResponse | null | undefined)[], today: string): Map<string, MapBranchAvailability> {
    const byBranch = new Map<string, MapBranchAvailability>();
    for (const answer of answers) {
        if (!answer) continue;
        for (const business of answer.businesses) {
            for (const branch of business.branches) {
                if (branch.status !== 'ok') continue;
                const nearest: MapNearest = branch.nearest
                    ? { kind: 'time', startAt: branch.nearest.startAt, day: branch.nearest.day, tz: business.tz }
                    : { kind: 'none' };
                byBranch.set(branch.branchId, {
                    nearest,
                    hasPromotion: Boolean(branch.hasPromotion ?? business.hasPromotion),
                    freeToday: nearest.kind === 'time' && nearest.day === today,
                });
            }
        }
    }
    return byBranch;
}

type CacheEntry = { at: number; data: AvailabilityResponse };
const answerCache = new Map<string, CacheEntry>();

/** Test hook: forget cached answers between cases. */
export function clearMapAvailabilityCache(): void {
    answerCache.clear();
}

async function fetchAnswer(url: string, signal: AbortSignal): Promise<AvailabilityResponse | null> {
    const cached = answerCache.get(url);
    if (cached && Date.now() - cached.at < MAP_AVAILABILITY_STALE_MS) return cached.data;
    try {
        const response = await fetch(url, { signal, credentials: 'omit' });
        const body = (await response.json()) as { ok?: boolean; data?: AvailabilityResponse };
        if (!response.ok || !body.ok || !body.data) return null;
        answerCache.set(url, { at: Date.now(), data: body.data });
        return body.data;
    } catch {
        // No retries: the map stays usable without times (§5.13).
        return null;
    }
}

/** S3 for every business on the map (today, the client's audience), one request per 20 businesses. */
export function useMapAvailability(branches: readonly { businessId: string }[], audience: ClientAudience | null): Map<string, MapBranchAvailability> {
    const today = homeToday();
    const urls = useMemo(
        () => mapBusinessChunks(branches).map((ids) => mapAvailabilityUrl(ids, today, audience)),
        [audience, branches, today],
    );
    const key = urls.join('|');
    const [state, setState] = useState<{ key: string; answers: (AvailabilityResponse | null)[] }>({ key: '', answers: [] });

    useEffect(() => {
        if (!urls.length) return;
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), MAP_AVAILABILITY_TIMEOUT_MS);
        void Promise.all(urls.map((url) => fetchAnswer(url, controller.signal))).then((answers) => {
            if (!controller.signal.aborted) setState({ key, answers });
        });
        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
        // `key` is the identity of `urls`.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);

    return useMemo(
        () => branchAvailabilityMap(state.key === key ? state.answers : [], today),
        [key, state, today],
    );
}
