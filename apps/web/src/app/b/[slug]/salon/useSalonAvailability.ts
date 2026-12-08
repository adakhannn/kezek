'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { AvailabilityResponse, BranchAvailability } from '@/lib/publicAvailability';

/** Availability is an enhancement (§5.13): after 10 s the panel says it failed and offers «Повторить». */
const TIMEOUT_MS = 10_000;
/** Ticking several services in a row asks once. */
const DEBOUNCE_MS = 250;

export type SalonAvailabilityQuery = {
    slug: string;
    branchId: string;
    day: string;
    serviceIds: readonly string[];
    staffId: string | null;
    audience: string | null;
};

export type SalonAvailabilityState =
    | { kind: 'loading' }
    | { kind: 'error' }
    | { kind: 'ok'; branch: Extract<BranchAvailability, { status: 'ok' }>; tz: string; day: string };

/** GET /api/public/availability for one branch of the salon (contract: docs/api/BOOKING_AND_CATALOG.md). */
export function salonAvailabilityUrl(query: SalonAvailabilityQuery): string {
    const params = new URLSearchParams({ slug: query.slug, day: query.day, branch: query.branchId });
    // Sorted, so the same choice is one CDN key whatever the tick order.
    for (const id of [...query.serviceIds].sort()) params.append('service', id);
    if (query.staffId) params.set('staff', query.staffId);
    // With services chosen the audience changes nothing; without them it keeps the panel to the client's side.
    if (query.audience && query.serviceIds.length === 0) params.set('audience', query.audience);
    return `/api/public/availability?${params.toString()}`;
}

/** Reads the branch out of the S answer; anything else (unknown branch, failed branch) is an error. */
export function branchAvailabilityOf(body: AvailabilityResponse | undefined, branchId: string): SalonAvailabilityState {
    const business = body?.businesses[0];
    const branch = business?.branches.find((item) => item.branchId === branchId);
    return business && branch && branch.status === 'ok'
        ? { kind: 'ok', branch, tz: business.tz, day: body.day }
        : { kind: 'error' };
}

/**
 * The salon panel's free time (direction §5.2 item 4). Asked without credentials so the CDN answer is
 * shared; the previous answer stays on screen (the caller dims it) while a new choice loads; only the
 * page's first answer plays the strip fill.
 */
export function useSalonAvailability(query: SalonAvailabilityQuery | null) {
    const url = query ? salonAvailabilityUrl(query) : null;
    const branchId = query?.branchId ?? '';
    const [state, setState] = useState<{ url: string; value: SalonAvailabilityState; first: boolean } | null>(null);
    const [attempt, setAttempt] = useState(0);
    const hasAnswer = useRef(false);

    useEffect(() => {
        if (!url) return undefined;
        let cancelled = false;
        const controller = new AbortController();
        let timeout: number | undefined;
        const start = window.setTimeout(() => {
            timeout = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
            (async () => {
                let value: SalonAvailabilityState;
                try {
                    const response = await fetch(url, { signal: controller.signal, credentials: 'omit' });
                    const body = (await response.json()) as { ok?: boolean; data?: AvailabilityResponse };
                    value = response.ok && body.ok ? branchAvailabilityOf(body.data, branchId) : { kind: 'error' };
                } catch {
                    value = { kind: 'error' };
                }
                if (cancelled) return;
                window.clearTimeout(timeout);
                const first = !hasAnswer.current && value.kind === 'ok';
                if (value.kind === 'ok') hasAnswer.current = true;
                setState({ url, value, first });
            })();
        }, hasAnswer.current ? DEBOUNCE_MS : 0);
        return () => {
            cancelled = true;
            window.clearTimeout(start);
            window.clearTimeout(timeout);
            controller.abort();
        };
    }, [url, branchId, attempt]);

    const retry = useCallback(() => {
        setState(null);
        setAttempt((value) => value + 1);
    }, []);

    const current = state && state.url === url ? state.value : null;
    const previous = state && state.url !== url && state.value.kind === 'ok' ? state.value : null;
    return {
        /** The answer for the current choice, else the previous one while loading, else loading. */
        value: current ?? previous ?? ({ kind: 'loading' } as SalonAvailabilityState),
        /** A new choice is loading over an older answer. */
        refreshing: !current && Boolean(previous),
        /** Play the strip fill: the page's first answer only, never on a refresh. */
        animate: Boolean(current && current.kind === 'ok' && state?.first),
        retry,
    };
}
