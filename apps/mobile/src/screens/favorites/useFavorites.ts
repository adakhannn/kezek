import { useCallback, useMemo } from 'react';
import { useNavigation } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { FavoriteItem, FavoritesListResponse } from '@shared-client/favorites';

import { useLanguage } from '../../i18n';
import { useNavigationSession } from '../../navigation/NavigationSessionContext';
import {
    favoriteErrorText,
    favoritesFailure,
    favoritesKeys,
    favoritesUnavailable,
    fetchFavoriteIds,
    fetchFavorites,
    retryFavoritesRead,
    setFavorite,
} from './favoritesApi';
import { useFavoritesToast } from './favoritesToast';
import { savePendingFavorite } from './pendingFavorite';

/**
 * Whether the server offers favorites, and which branches are saved (GET /api/me/favorites/ids, which
 * answers signed out too). Shown only after an HTTP answer: the ids, a signed-out 401 (the feature is on)
 * or another refusal that is not «off» (503 service_unavailable / 404 of an older server, CONTRACT §5A).
 * Until then, and after a lost connection, no heart is drawn rather than a wrong empty one.
 */
export function useFavoriteIds() {
    const { session } = useNavigationSession();
    const userId = session?.user?.id ?? null;
    const query = useQuery({
        queryKey: favoritesKeys.ids(userId),
        queryFn: fetchFavoriteIds,
        retry: retryFavoritesRead,
        staleTime: 60_000,
    });
    const answered = !!query.data || (!!query.error && favoritesFailure(query.error).status !== null);
    const available = answered && !(query.error && favoritesUnavailable(query.error));
    const ids = useMemo(() => new Set(userId ? query.data ?? [] : []), [query.data, userId]);
    return { userId, available, ids, probing: query.isLoading };
}

const withId = (ids: readonly string[] | undefined, id: string) => (ids?.includes(id) ? [...ids] : [...(ids ?? []), id]);
const withoutId = (ids: readonly string[] | undefined, id: string) => (ids ?? []).filter((value) => value !== id);

type SignInNavigation = { navigate: (screen: 'Auth', params: { screen: 'SignIn' }) => void };

/**
 * The heart's behaviour (CONTRACT §5A): signed out, the branch is kept for after the sign-in and the
 * sign-in opens; signed in, the heart flips at once, PUT/DELETE follows, and a failure flips it back with
 * a toast (the server's text, e.g. the limit, or «Нет сети»). Writes are idempotent, so there is no queue.
 */
export function useFavoriteToggle() {
    const { userId, available, ids } = useFavoriteIds();
    const queryClient = useQueryClient();
    const { showToast } = useFavoritesToast();
    const { t } = useLanguage();
    const navigation = useNavigation() as unknown as SignInNavigation;

    const toggle = useCallback(async (branchId: string, next?: boolean) => {
        if (!userId) {
            await savePendingFavorite(branchId);
            showToast(t('favorites.signIn'), 'info');
            navigation.navigate('Auth', { screen: 'SignIn' });
            return;
        }
        const key = favoritesKeys.ids(userId);
        const listKey = favoritesKeys.list(userId);
        const want = next ?? !(queryClient.getQueryData<string[]>(key) ?? []).includes(branchId);
        void queryClient.cancelQueries({ queryKey: key });
        queryClient.setQueryData<string[]>(key, (current) => (want ? withId(current, branchId) : withoutId(current, branchId)));
        const listBefore = queryClient.getQueryData<FavoritesListResponse>(listKey);
        if (!want && listBefore) {
            queryClient.setQueryData<FavoritesListResponse>(listKey, { ...listBefore, items: listBefore.items.filter((item) => item.branchId !== branchId) });
        }
        try {
            await setFavorite(branchId, want);
            showToast(t(want ? 'favorites.added' : 'favorites.removed'), 'success');
            void queryClient.invalidateQueries({ queryKey: listKey });
        } catch (error) {
            queryClient.setQueryData<string[]>(key, (current) => (want ? withoutId(current, branchId) : withId(current, branchId)));
            if (listBefore) queryClient.setQueryData(listKey, listBefore);
            showToast(favoriteErrorText(error, { offline: t('favorites.offline'), fallback: t('favorites.error') }), 'error');
        }
    }, [navigation, queryClient, showToast, t, userId]);

    return { available, signedIn: !!userId, isFavorite: (branchId: string) => ids.has(branchId), ids, toggle };
}

/**
 * The signed-in client's full list (cabinet screen, home block); off until the probe says the feature is on.
 * `loading` covers the probe too: the list query is still idle then, and «nothing saved» would flash.
 */
export function useFavoritesList() {
    const { userId, available, probing } = useFavoriteIds();
    const query = useQuery({
        queryKey: favoritesKeys.list(userId),
        queryFn: fetchFavorites,
        enabled: !!userId && available,
        retry: retryFavoritesRead,
        staleTime: 30_000,
    });
    const items: FavoriteItem[] = query.data?.items ?? [];
    return { userId, available: available && !(query.error && favoritesUnavailable(query.error)), items, query, loading: probing || query.isLoading };
}
