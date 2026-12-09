import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { useLanguage } from '../../i18n';
import { favoriteErrorText, favoritesKeys, favoritesUnavailable, setFavorite } from './favoritesApi';
import { useFavoritesToast } from './favoritesToast';
import { takePendingFavorite } from './pendingFavorite';

/**
 * Completes a heart tapped while signed out (favorites CONTRACT §5A): once an account is signed in, the
 * kept branch (≤ 30 min old) is added once and «Добавлено в избранное» shown. The intent is removed before
 * the request, so it never repeats; a failure says why (the limit, no connection), a feature that is off
 * says nothing. Mounted once in RootNavigator; draws nothing.
 */
export function PendingFavoriteSync({ userId }: { userId: string | null }) {
    const queryClient = useQueryClient();
    const { showToast } = useFavoritesToast();
    const { t } = useLanguage();

    useEffect(() => {
        if (!userId) return;
        let active = true;
        void (async () => {
            const pending = await takePendingFavorite();
            if (!pending || !active) return;
            try {
                await setFavorite(pending.branchId, true);
                void queryClient.invalidateQueries({ queryKey: favoritesKeys.all });
                showToast(t('favorites.added'), 'success');
            } catch (error) {
                if (favoritesUnavailable(error)) return;
                showToast(favoriteErrorText(error, { offline: t('favorites.offline'), fallback: t('favorites.error') }), 'error');
            }
        })();
        return () => {
            active = false;
        };
        // Only a new account consumes the intent; the language and toast never re-run it.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId]);

    return null;
}
