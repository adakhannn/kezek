import { useQuery } from '@tanstack/react-query';

import { rankingKeys, rankingsApi } from './rankingsApi';

/**
 * Whether the public master top is open anywhere (audit P2, GET /api/rankings/periods `rankingsOpen`).
 * The home and the cabinet show their «Лучшие мастера» entry only when true: while loading, after a
 * failure or on an older server without the field the entry stays hidden, as the site hides /top.
 */
export function useRankingsOpen(): boolean {
    const { data } = useQuery({
        queryKey: rankingKeys.periods,
        queryFn: rankingsApi.periods,
        // Opens by itself when a city reaches the threshold; the server caches it for about an hour.
        staleTime: 10 * 60_000,
        retry: false,
    });
    return data?.rankingsOpen === true;
}
