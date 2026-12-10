'use client';

import { useEffect, useRef } from 'react';

import {
    consumeFavoriteSignInIntent,
    dismissFavoritesToast,
    ensureFavoritesLoaded,
    pathWithoutPendingFavorite,
    readPendingFavorite,
    setFavorite,
    useFavoritesState,
    type FavoritesT,
} from './favoritesStore';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ToastContainer } from '@/components/ui/Toast';

/**
 * Once per page with hearts: the favorites toasts (no probe of its own), and the branch a visitor chose before signing in.
 * Back from sign-in with `?fav=<branchId>` and a session, the page sends `PUT`, says «Добавлено в
 * избранное» and drops `fav` from the address (CONTRACT §5A, site). Without a session (sign-in was left)
 * `fav` is dropped and nothing is sent. `fav` counts only when this tab itself started that sign-in from a
 * heart within 30 minutes (`consumeFavoriteSignInIntent`); a `?fav=` link from elsewhere is dropped unread.
 */
export function FavoritesRoot() {
    const { t } = useLanguage();
    const favorites = useFavoritesState();
    const handled = useRef(false);

    useEffect(() => {
        if (handled.current) return;
        handled.current = true;
        const branchId = readPendingFavorite(window.location.search);
        if (!branchId) return;
        const startedHere = consumeFavoriteSignInIntent(branchId);
        void (async () => {
            if (startedHere) {
                const status = await ensureFavoritesLoaded();
                if (status === 'ready') await setFavorite(branchId, true, t as FavoritesT, { toastSuccess: true });
            }
            // The app router keeps history.replaceState in sync (as the home day switch does); no router
            // dependency, so hearts also work on pages rendered without one.
            window.history.replaceState(window.history.state, '', pathWithoutPendingFavorite(window.location));
        })();
    }, [t]);

    return <ToastContainer toasts={favorites.toasts} onRemove={dismissFavoritesToast} />;
}
