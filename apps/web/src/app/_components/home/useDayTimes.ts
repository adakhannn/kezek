'use client';

import { useEffect, useState } from 'react';

import { availabilityUrl, byPage, joinAvailability, type AvailabilityQuery } from './homeModel';

import type { AvailabilityResponse } from '@/lib/publicAvailability';

const TIMEOUT_MS = 10_000;

/** Asked without cookies, so the CDN answers for everybody. Free time is an extra of the plates: a failure is an answer too. */
async function askTimes(url: string, signal: AbortSignal): Promise<AvailabilityResponse | null> {
    try {
        const response = await fetch(url, { signal, credentials: 'omit' });
        const body = (await response.json()) as { ok?: boolean; data?: AvailabilityResponse };
        return response.ok && body.ok && body.data ? body.data : null;
    } catch {
        return null;
    }
}

const covers = (response: AvailabilityResponse, ids: readonly string[]) => {
    const known = new Set(response.businesses.map((item) => item.bizId));
    return ids.every((id) => known.has(id));
};

/**
 * The free time of the shown day. The page brings the times of the day it was opened with (`fromPage`); any other day, and a page that could
 * not read them, is asked by the browser. While an answer is on its way the previous one stays, for the same places. `moment` is when the
 * page was made: a page read again asks again.
 */
export function useDayTimes(query: AvailabilityQuery, fromPage: AvailabilityResponse | null, moment: string): {
    response: AvailabilityResponse | null;
    /** An answer is on its way. */
    waiting: boolean;
} {
    const key = [moment, ...byPage(query.ids).map((ids) => availabilityUrl({ ...query, ids }))].join(' ');
    const [asked, setAsked] = useState<{ answers: Readonly<Record<string, AvailabilityResponse>>; failed: string | null }>({ answers: {}, failed: null });
    const known = (fromPage?.day === query.day ? fromPage : null) ?? asked.answers[key] ?? null;
    const [last, setLast] = useState(known);
    if (known && known !== last) setLast(known);
    const waiting = !known && query.ids.length > 0 && asked.failed !== key;

    useEffect(() => {
        if (!waiting) return;
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS);
        let gone = false;
        const urls = key.split(' ').slice(1);
        void Promise.all(urls.map((url) => askTimes(url, controller.signal))).then((parts) => {
            if (gone) return;
            const response = joinAvailability(parts);
            setAsked((before) => (response
                ? { answers: { ...before.answers, [key]: response }, failed: null }
                // Not kept: the day is asked again when somebody comes back to it.
                : { ...before, failed: key }));
        });
        return () => {
            gone = true;
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [key, waiting]);

    return { response: known ?? (waiting && last && covers(last, query.ids) ? last : null), waiting };
}
