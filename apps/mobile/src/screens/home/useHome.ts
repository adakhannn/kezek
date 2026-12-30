import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import {
    HOME_PAGE_SIZE,
    HOME_PLATES_STEP,
    firstPlates,
    homeDayNote,
    homeRows,
    homeToday,
    parseHomeDay,
    type HomeKind,
    type HomeRow,
} from '@shared-client/homePlates';

import { useAudience } from '../../contexts/AudienceContext';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { useNow } from '../../hooks/useNow';
import { useScreenFocused } from '../../hooks/useScreenFocused';
import { trackMobileEvent } from '../../lib/analytics';
import { useFavoriteIds } from '../favorites/useFavorites';

import { NO_FACTS, fetchHomePage, type HomeFilters, type HomePage } from './homeApi';
import { useHomeVisit } from './homeVisit';
import { keepHome, lastHome } from './lastHome';
import { HOME_TIMES_ROOT, useDayTimes } from './useDayTimes';

const HOME_LIST_ROOT = 'home';
const LIST_STALE_MS = 60_000;

export type HomePlate = { row: HomeRow; /** Its free time is on the way. */ loading: boolean };

const keyOf = ({ audience, kind, q }: HomeFilters) => [audience, kind, q].join('|');

/**
 * The data of «Живые таблички» (direction §5.1). The words, the kind and the day live in memory; the side is the client's own choice for
 * the whole app. The list comes by pages of 20 and the free times of every page are asked apart (`useDayTimes`). While another list is on
 * its way the present one stays, dimmed, with the filters it was read for. At the start of the app the places of last time hang until the
 * first list is there (`lastHome`), and their free times are asked beside it.
 */
export function useHome() {
    const client = useQueryClient();
    const { audience, choose: chooseAudience, saveFailed: audienceFailed, ready } = useAudience();
    const { isOffline } = useNetworkStatus();
    const { ids: favorites } = useFavoriteIds();
    const focused = useScreenFocused();
    const { now, refresh: refreshNow } = useNow();
    const [q, search] = useState('');
    const [kind, chooseKind] = useState<string | null>(null);
    const [picked, chooseDay] = useState<string | null>(null);
    const [opened, setOpened] = useState<Readonly<Record<string, number>>>({});
    const [refreshing, setRefreshing] = useState(false);

    const today = homeToday(now);
    // A picked day that has passed is not a choice any more.
    const chosen = useMemo(() => (picked && picked >= today ? parseHomeDay(picked, new Date(`${today}T06:00:00Z`)) : null), [picked, today]);
    const wanted: HomeFilters = useMemo(() => ({ audience, kind, q }), [audience, kind, q]);

    const [last] = useState(lastHome);
    const kept = useMemo(
        (): InfiniteData<HomePage, number> | undefined => (ready && last?.filters.audience === audience ? { pages: [last], pageParams: [1] } : undefined),
        [audience, last, ready],
    );
    const list = useInfiniteQuery({
        queryKey: [HOME_LIST_ROOT, audience, kind, q] as const,
        // The stored side first: no list of everybody that is replaced a moment later.
        enabled: ready,
        initialPageParam: 1,
        queryFn: async ({ pageParam }) => {
            const page = await fetchHomePage(wanted, pageParam);
            // The list everybody begins from.
            if (pageParam === 1 && !kind && !q) keepHome(page);
            return page;
        },
        getNextPageParam: (last: HomePage, all: HomePage[]) => (all.length * HOME_PAGE_SIZE < last.total ? all.length + 1 : undefined),
        placeholderData: (previous) => previous ?? kept,
        staleTime: LIST_STALE_MS,
    });
    // Without a connection the next list does not come: the present one must not stand for it.
    const paused = list.fetchStatus === 'paused' && (list.isPending || list.isPlaceholderData);
    const data = paused ? undefined : list.data;
    const pages = useMemo(() => {
        // Between two pages the catalogue can shift by a place.
        const seen = new Set<string>();
        return (data?.pages ?? []).map((page) => ({
            ...page,
            salons: page.salons.filter(({ id }) => !seen.has(id) && seen.add(id)),
        }));
    }, [data]);
    const first = pages[0];
    const filters = first?.filters ?? wanted;

    // A list that was not read must still let the chosen kind be taken off.
    const [knownKinds, setKnownKinds] = useState<readonly HomeKind[] | null>(null);
    if (first && first.kinds !== knownKinds) setKnownKinds(first.kinds);

    // Sorted: the same places in another order than last time are the same question.
    const ids = useMemo(() => pages.map((page) => page.salons.map((salon) => salon.id).sort()), [pages]);
    const times = useDayTimes({ pages: ids, chosen, today, audience: filters.audience });

    const plates = useMemo(
        () => pages.flatMap(({ salons }, index): HomePlate[] => homeRows(salons, times.parts[index] ?? null, favorites)
            .map((row) => ({ row, loading: times.loading[index] ?? false }))),
        [favorites, pages, times.loading, times.parts],
    );
    // Who takes people from the queue is about this moment, not about a day somebody has chosen ahead.
    const queues = useMemo(
        () => new Set(chosen && chosen.day !== today ? [] : pages.flatMap((page) => page.queues)),
        [chosen, pages, today],
    );

    const listKey = keyOf(filters);
    const total = first?.total ?? 0;
    const shown = plates.slice(0, opened[listKey] ?? firstPlates(total));
    const { hasNextPage, fetchNextPage, isFetchingNextPage, isFetchNextPageError, refetch } = list;
    const showMore = () => {
        const next = shown.length + HOME_PLATES_STEP;
        setOpened((known) => ({ ...known, [listKey]: next }));
        if (next > plates.length && hasNextPage) void fetchNextPage();
    };

    useEffect(() => {
        trackMobileEvent({ eventType: 'home_view' });
    }, []);

    useEffect(() => {
        const subscription = AppState.addEventListener('change', (status) => {
            if (status === 'active') refreshNow();
        });
        return () => subscription.remove();
    }, [refreshNow]);

    // Back from a place: a time told a while ago may be taken by now, and a live queue may be closed.
    const visited = useRef(false);
    useEffect(() => {
        if (!focused) return;
        if (visited.current) {
            refreshNow();
            for (const root of [HOME_LIST_ROOT, HOME_TIMES_ROOT]) {
                void client.refetchQueries({ queryKey: [root], type: 'active', stale: true }, { cancelRefetch: false });
            }
        }
        visited.current = true;
    }, [client, focused, refreshNow]);

    const refresh = async () => {
        refreshNow();
        // Without a connection an answer would be waited for until it comes back.
        if (isOffline) return;
        setRefreshing(true);
        await Promise.allSettled([refetch(), client.refetchQueries({ queryKey: [HOME_TIMES_ROOT], type: 'active' })]);
        setRefreshing(false);
    };

    return {
        now,
        today,
        isOffline,
        visit: useHomeVisit(now),

        q,
        search,
        kind,
        chooseKind,
        audience,
        chooseAudience,
        audienceFailed,
        /** Null until the first answer; when it has failed there are none to offer. */
        kinds: first?.kinds ?? knownKinds ?? (list.isError || paused ? [] : null),
        facts: first?.facts ?? NO_FACTS,

        /** The day of the switch; `shownDay` is the day of the plates. */
        day: times.day,
        shownDay: times.shownDay,
        chooseDay,
        note: times.stale ? null : homeDayNote({ response: times.response, shownDay: times.shownDay, chosen, today }),

        /** The filters of the list in hand. */
        filters,
        plates: shown,
        total,
        queues,
        /** What was chosen last is on its way: the plates are of other filters or of another day. */
        dimmed: listKey !== keyOf(wanted) || times.stale,
        failed: !data && (list.isError || paused),
        waiting: !data && !list.isError && !paused,
        busy: list.isFetching,
        retry: () => void refetch(),
        hasMore: shown.length < plates.length || hasNextPage,
        showMore,
        /** The next plates cannot be asked for yet. */
        moreBusy: isFetchingNextPage || list.isPlaceholderData,
        moreFailed: isFetchNextPageError,

        refreshing,
        refresh,
    };
}
