import { useMemo, useState } from 'react';
import { useQueries, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import type { ClientAudience } from '@shared-client/audience';
import { joinAvailability, opensOnTomorrow, ownHomeDay, type HomeDay } from '@shared-client/homePlates';

import { fetchHomeAvailability, type AvailabilityAnswer } from './homeAvailability';

export const HOME_TIMES_ROOT = 'home-availability';
/** Package S contract: the app keeps the free times 60 s. */
const STALE_MS = 60_000;

type Times = AvailabilityAnswer | null;

const timesKey = (day: string, audience: ClientAudience | null, ids: readonly string[]) => [HOME_TIMES_ROOT, day, audience, ids.join(',')] as const;

const timesOf = (results: UseQueryResult<AvailabilityAnswer>[]) => ({
    parts: results.map((result): Times => result.data ?? null),
    // A request that waits for the connection is not on its way: its places have no known time.
    loading: results.map((result) => result.isLoading),
});

/**
 * The free times of the places in hand, one request for each page of the list, and the day the plates stand on: the chosen one, else today,
 * else tomorrow when today is over everywhere. While another day is on its way the plates stay on the previous one.
 */
export function useDayTimes({ pages, chosen, today, audience }: {
    /** The ids of the places, by pages of the list. */
    pages: readonly (readonly string[])[];
    /** The day the person chose; null while the list stands on its own. */
    chosen: HomeDay | null;
    today: string;
    /** The side the list was read for. */
    audience: ClientAudience | null;
}) {
    const client = useQueryClient();
    const asked = chosen?.day ?? today;
    const { parts: answers, loading } = useQueries({
        queries: pages.map((ids) => ({
            queryKey: timesKey(asked, audience, ids),
            queryFn: () => fetchHomeAvailability({ day: asked, bizIds: ids, audience }),
            enabled: ids.length > 0,
            staleTime: STALE_MS,
            refetchOnWindowFocus: true,
            retry: 1,
        })),
        // Written here on purpose: given the same function, the library passes on the previous questions' answers for one render more.
        combine: (results) => timesOf(results),
    });
    const waiting = loading.some(Boolean);

    // What the plates stood on when nothing was on its way.
    const [settled, setSettled] = useState({ asked, shown: asked, evening: false });
    const previous = useMemo(
        () => (waiting && settled.asked !== asked
            ? pages.map((ids): Times => client.getQueryData<AvailabilityAnswer>(timesKey(settled.asked, audience, ids)) ?? null)
            : null),
        [asked, audience, client, pages, settled.asked, waiting],
    );
    const stale = previous?.some((part) => part !== null) ?? false;
    const parts = stale && previous ? previous : answers;
    const response = useMemo(() => joinAvailability(parts), [parts]);

    // Until the next list tells, it is expected to stand on tomorrow as the previous one did.
    const evening = response ? opensOnTomorrow(response, today) : waiting && settled.evening;
    const day = chosen ?? ownHomeDay(evening, today);
    if (!waiting && (settled.asked !== asked || settled.shown !== day.day || (!chosen && settled.evening !== evening))) {
        setSettled({ asked, shown: day.day, evening: chosen ? settled.evening : evening });
    }

    return {
        day,
        /** The day of the plates; behind `day` while its times are on their way. */
        shownDay: stale ? settled.shown : day.day,
        stale,
        response,
        parts,
        /** By pages: nothing is known yet, and it will be. */
        loading: useMemo(() => loading.map((busy, index) => busy && !parts[index]), [loading, parts]),
    };
}
