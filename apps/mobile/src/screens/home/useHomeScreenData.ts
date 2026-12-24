import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query';

import { apiRequest } from '../../lib/api';
import { fetchCurrentUser } from '../../lib/currentUser';
import { logDebug } from '../../lib/log';
import { useAudience } from '../../contexts/AudienceContext';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { trackMobileEvent } from '../../lib/analytics';
import type { ClientBookingListItemDto } from '@shared-client/types';

import type { HomeBooking, HomeBusiness, RecentPlace } from './types';
import { BUSINESSES_PAGE_SIZE, fetchBranchAddresses, fetchCatalogPage } from './homeCatalog';
import {
    addIsoDays,
    buildHomeSections,
    fetchHomeAvailability,
    fetchSpecialtyTiles,
    homeToday,
    mergeAvailability,
    type SpecialtySlug,
} from './homeAvailability';
import { pushRecentSearch, readRecentSearches, saveRecentSearches } from './recentSearches';
import { useNearbyBranches } from './useNearbyBranches';
import { bookingKeys } from '../../lib/bookingQueryKeys';

const NETWORK_ERROR_RE = /network request failed|failed to fetch|network/i;
/** Package S contract: the app keeps availability 60 s and refreshes on focus and pull-to-refresh. */
export const AVAILABILITY_STALE_MS = 60_000;
const SPECIALTIES_STALE_MS = 5 * 60_000;

type ApiEnvelope<T> = {
    ok?: boolean;
    data?: T;
};

function unwrapList<T>(payload: T[] | ApiEnvelope<T[]> | null | undefined): T[] {
    if (Array.isArray(payload)) return payload;
    if (payload && typeof payload === 'object' && Array.isArray(payload.data)) return payload.data;
    return [];
}

function mapBookingDto(booking: ClientBookingListItemDto): HomeBooking {
    return {
        id: booking.id,
        start_at: booking.start_at,
        end_at: booking.end_at,
        status: booking.status,
        business: booking.business
            ? {
                  name: booking.business.name ?? '',
                  slug: booking.business.slug ?? null,
                  tz: booking.business.tz ?? null,
              }
            : null,
        branch: booking.branch
            ? {
                  name: booking.branch.name ?? null,
              }
            : null,
        service: booking.service
            ? {
                  name_ru: booking.service.name_ru ?? '',
                  name_ky: booking.service.name_ky ?? null,
                  name_en: booking.service.name_en ?? null,
              }
            : null,
        ...(booking.walk_in ? { walkIn: true } : {}),
    };
}

/**
 * Home data of direction C (docs/design/CLIENT_DESIGN_DIRECTION.md §5.1): the catalogue (with the
 * tile's `specialty` and the applied search), the specialty tiles, the free time of the loaded salons
 * on the chosen day (package S), branch addresses, and the signed-in extras. State is in memory: the
 * tile, the day and the query.
 */
export function useHomeScreenData() {
    const [search, setSearch] = useState('');
    const [specialty, setSpecialty] = useState<SpecialtySlug | null>(null);
    const [today, setToday] = useState(() => homeToday());
    const [day, setDay] = useState(today);
    const [recentSearches, setRecentSearches] = useState<string[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    const [hasNetworkError, setHasNetworkError] = useState(false);
    const { isOffline } = useNetworkStatus();
    const wasOfflineRef = useRef(isOffline);
    // «Для кого» (docs/AUDIENCE_SPLIT.md): the side filters the catalogue, the tiles and «Рядом».
    const { audience, ready: audienceReady } = useAudience();
    const nearby = useNearbyBranches(audience);

    useEffect(() => {
        trackMobileEvent({ eventType: 'home_view' });
        let mounted = true;
        void readRecentSearches().then((list) => {
            if (mounted) setRecentSearches(list);
        });
        return () => {
            mounted = false;
        };
    }, []);

    // null while browsing signed out (C1): the home screen then shows only the catalogue.
    const { data: user } = useQuery({
        queryKey: ['user'],
        queryFn: fetchCurrentUser,
    });

    const {
        data: businessPages,
        isLoading: isBusinessesLoading,
        refetch: refetchBusinesses,
        error: businessesError,
        fetchNextPage,
        hasNextPage,
        isFetchingNextPage,
    } = useInfiniteQuery<HomeBusiness[]>({
        queryKey: ['businesses', search, specialty, audience],
        // The stored side first: no unfiltered list that is replaced a moment later.
        enabled: audienceReady,
        initialPageParam: 1,
        queryFn: ({ pageParam }) =>
            fetchCatalogPage({ search, specialty, audience, page: typeof pageParam === 'number' ? pageParam : 1 }),
        getNextPageParam: (lastPage, allPages) => {
            if (lastPage.length < BUSINESSES_PAGE_SIZE) return undefined;
            const previousPage = allPages.at(-2);
            const isRepeatedLegacyPage =
                previousPage?.length === lastPage.length &&
                previousPage[0]?.id === lastPage[0]?.id &&
                previousPage.at(-1)?.id === lastPage.at(-1)?.id;
            return isRepeatedLegacyPage ? undefined : allPages.length + 1;
        },
    });

    const pageIds = useMemo(() => {
        const seen = new Set<string>();
        return (businessPages?.pages ?? []).map((page) =>
            page.map((business) => business.id).filter((id) => (seen.has(id) ? false : (seen.add(id), true))));
    }, [businessPages]);

    const businesses = useMemo(() => {
        const unique = new Map<string, HomeBusiness>();
        businessPages?.pages.forEach((page) => page.forEach((business) => unique.set(business.id, business)));
        return Array.from(unique.values());
    }, [businessPages]);

    // Tiles: only specialties with salons for this side (S5). A failure hides them.
    const specialtiesQuery = useQuery({
        queryKey: ['public-specialties', audience],
        queryFn: () => fetchSpecialtyTiles(audience),
        enabled: audienceReady,
        staleTime: SPECIALTIES_STALE_MS,
    });

    // Free time per loaded page (≤ 20 salons each, S3); an enhancement — rows render without it.
    const availabilityQueries = useQueries({
        queries: pageIds.filter((ids) => ids.length > 0).map((ids) => ({
            queryKey: ['home-availability', day, specialty, audience, ids.join(',')],
            queryFn: () => fetchHomeAvailability({ day, bizIds: ids, specialty, audience }),
            staleTime: AVAILABILITY_STALE_MS,
            refetchOnWindowFocus: true,
            retry: 1,
        })),
    });
    const availabilityData = availabilityQueries.map((query) => query.data);
    const availabilityKey = availabilityQueries.map((query) => query.dataUpdatedAt).join(',');
    const availability = useMemo(
        () => mergeAvailability(availabilityData),
        // The data array is new every render; dataUpdatedAt says when an answer changed.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [availabilityKey],
    );

    // Branch addresses per loaded page (M12): the next page asks only for its own salons.
    const addressQueries = useQueries({
        queries: pageIds.filter((ids) => ids.length > 0).map((ids) => {
            const sorted = [...ids].sort();
            return {
                queryKey: ['home-branch-addresses', sorted.join(',')],
                queryFn: () => fetchBranchAddresses(sorted),
                staleTime: 10 * 60_000,
            };
        }),
    });
    const addressData = addressQueries.map((query) => query.data);
    const addressKey = addressQueries.map((query) => query.dataUpdatedAt).join(',');
    const branchAddresses = useMemo(
        () => Object.assign({}, ...addressData.filter(Boolean)) as Record<string, string>,
        // The data array is new every render; dataUpdatedAt says when an answer changed.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [addressKey],
    );

    const { data: bookings = [] } = useQuery<HomeBooking[]>({
        queryKey: bookingKeys.home(user?.id),
        enabled: !!user?.id,
        queryFn: async () => {
            if (!user?.id) return [];
            const payload = await apiRequest<ClientBookingListItemDto[] | ApiEnvelope<ClientBookingListItemDto[]>>('/mobile/bookings');
            const data = unwrapList(payload);
            logDebug('HomeScreen', 'Home bookings loaded', { count: data.length });
            return data.map(mapBookingDto);
        },
    });

    useEffect(() => {
        if (!businessesError) {
            setHasNetworkError(false);
            return;
        }
        const message = businessesError instanceof Error ? businessesError.message : String(businessesError);
        if (NETWORK_ERROR_RE.test(message)) setHasNetworkError(true);
    }, [businessesError]);

    useEffect(() => {
        const wasOffline = wasOfflineRef.current;
        wasOfflineRef.current = isOffline;
        if (wasOffline && !isOffline && hasNetworkError) void refetchBusinesses();
    }, [hasNetworkError, isOffline, refetchBusinesses]);

    const nextVisit = useMemo(() => {
        const nowTime = Date.now();
        return bookings
            .filter((booking) => {
                // A place in the live queue has its own card above, with a time that moves with the queue.
                if (booking.walkIn || booking.status === 'cancelled' || booking.status === 'no_show') return false;
                const start = new Date(booking.start_at).getTime();
                return Number.isFinite(start) && start >= nowTime;
            })
            .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime())[0] ?? null;
    }, [bookings]);

    const recentPlaces = useMemo(() => {
        const seen = new Set<string>();
        const places: RecentPlace[] = [];
        [...bookings]
            .sort((a, b) => new Date(b.start_at).getTime() - new Date(a.start_at).getTime())
            .forEach((booking) => {
                const slug = booking.business?.slug;
                const name = booking.business?.name;
                if (!slug || !name || seen.has(slug)) return;
                seen.add(slug);
                places.push({ slug, name });
            });
        return places.slice(0, 3);
    }, [bookings]);

    const sections = useMemo(
        () => buildHomeSections({ businesses, availability, day, today, plain: Boolean(search) }),
        [availability, businesses, day, search, today],
    );

    /** A new day since the screen opened (the app stayed open past midnight in Bishkek). */
    const syncToday = useCallback(() => {
        const current = homeToday();
        if (current === today) return;
        setToday(current);
        setDay((selected) => (selected < current ? current : selected));
    }, [today]);

    useEffect(() => {
        const subscription = AppState.addEventListener('change', (status) => {
            if (status === 'active') syncToday();
        });
        return () => subscription.remove();
    }, [syncToday]);

    const onRefresh = async () => {
        setRefreshing(true);
        syncToday();
        await Promise.all([
            refetchBusinesses(),
            specialtiesQuery.refetch(),
            ...availabilityQueries.map((query) => query.refetch()),
        ]);
        setRefreshing(false);
    };

    const applySearch = useCallback((query: string) => {
        const value = query.trim();
        setSearch(value);
        if (!value) return;
        setRecentSearches((list) => {
            const next = pushRecentSearch(list, value);
            void saveRecentSearches(next);
            return next;
        });
    }, []);

    const availabilityLoading = availabilityQueries.some((query) => query.isLoading);

    return {
        user,
        search,
        applySearch,
        clearSearch: () => setSearch(''),
        recentSearches,
        specialty,
        setSpecialty,
        specialtyTiles: specialtiesQuery.data ?? [],
        specialtiesLoading: specialtiesQuery.isLoading,
        today,
        tomorrow: addIsoDays(today, 1),
        day,
        setDay,
        syncToday,
        refreshing,
        businesses,
        sections,
        availabilityLoading,
        branchAddresses,
        nextVisit,
        recentPlaces,
        isBusinessesLoading: isBusinessesLoading || !audienceReady,
        businessesError,
        showOfflineBanner: isOffline || hasNetworkError,
        onRefresh,
        retryBusinesses: refetchBusinesses,
        loadMoreBusinesses: () => {
            if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
        },
        hasMoreBusinesses: Boolean(hasNextPage),
        isLoadingMoreBusinesses: isFetchingNextPage,
        ...nearby,
    };
}
