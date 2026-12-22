'use client';

import {
    favoriteBookingTarget,
    isFavoritesUnavailable,
    type FavoriteItem,
    type FavoritesListResponse,
} from '@shared-client/favorites';
import { publicReviewRating } from '@shared-client/reviewRating';
import { clsx } from 'clsx';
import { useCallback, useEffect, useState } from 'react';

import { FavoriteHeart } from './FavoriteHeart';
import { mergeFavoriteIds, useFavorites } from './favoritesStore';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { SalonThumb } from '@/components/ui/SalonThumb';
import { Skeleton } from '@/components/ui/Skeleton';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { shortAddress } from '@/lib/shortAddress';
import { suppliesFetch as apiFetch } from '@/lib/supplies/suppliesView';

export type FavoritesListState =
    | { kind: 'loading' }
    | { kind: 'off' }
    | { kind: 'anon' }
    | { kind: 'error' }
    | { kind: 'ok'; items: FavoriteItem[] };

/** «Записаться» of a favorite: the booking flow of that business on this branch, or null (grey row). */
export function favoriteBookingHref(item: FavoriteItem): string | null {
    const target = favoriteBookingTarget(item);
    return target ? `/b/${encodeURIComponent(target.slug)}/booking?branch=${encodeURIComponent(target.branchId)}` : null;
}

/** The salon page on this branch. */
export function favoriteSalonHref(item: FavoriteItem): string {
    return `/b/${encodeURIComponent(item.business.slug)}?branch=${encodeURIComponent(item.branchId)}`;
}

/**
 * GET /api/me/favorites (server order: last visit, then newest added). Rows removed on this page leave at
 * once: the list shows only branches the shared store still has (a failed removal brings the row back).
 */
export function useFavoritesList(enabled = true): { state: FavoritesListState; visible: FavoriteItem[]; reload: () => void } {
    const favorites = useFavorites();
    const [state, setState] = useState<FavoritesListState>({ kind: 'loading' });
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!enabled) return;
        let alive = true;
        void (async () => {
            const result = await apiFetch<FavoritesListResponse>('/api/me/favorites');
            if (!alive) return;
            if (result.ok) {
                const items = Array.isArray(result.data?.items) ? result.data.items : [];
                mergeFavoriteIds(items.map((item) => item.branchId));
                setState({ kind: 'ok', items });
            }
            else if (result.status === 401) setState({ kind: 'anon' });
            else if (isFavoritesUnavailable(result.status, result.error)) setState({ kind: 'off' });
            else setState({ kind: 'error' });
        })();
        return () => {
            alive = false;
        };
    }, [enabled, attempt]);

    const items = state.kind === 'ok' ? state.items : [];
    const visible = favorites.status === 'ready' ? items.filter((item) => favorites.ids.has(item.branchId)) : items;
    const reload = useCallback(() => {
        setState({ kind: 'loading' });
        setAttempt((value) => value + 1);
    }, []);
    return { state, visible, reload };
}

/** The branch line: the branch name when it is not just the salon's name, and the short address. */
function branchLine(item: FavoriteItem): string {
    const name = item.branch.name && item.branch.name !== item.business.name ? item.branch.name : null;
    return [name, shortAddress(item.branch.address)].filter(Boolean).join(' · ');
}

/** One row of the cabinet list: thumb, name, rating, branch + address, «Записаться», the heart to remove. */
export function FavoriteRow({ item }: { item: FavoriteItem }) {
    const { t } = useLanguage();
    const bookHref = favoriteBookingHref(item);
    const rating = publicReviewRating({ review_avg: item.business.reviewAvg, review_count: item.business.reviewCount });
    const line = branchLine(item);
    return (
        <li
            className={clsx('flex items-center gap-3 rounded-[var(--radius-card)] bg-[var(--surface-card)] p-3', !item.bookable && 'opacity-60')}
            data-testid="favorite-row"
            data-bookable={item.bookable ? 'true' : 'false'}
        >
            <SalonThumb name={item.business.name} coverUrl={item.business.coverUrl} logoUrl={item.business.logoUrl} size={48} />
            <div className="min-w-0 flex-1">
                <Link href={favoriteSalonHref(item)} className="kz-type-body-strong line-clamp-2 break-words text-[var(--text-primary)] hover:underline">
                    {item.business.name}
                </Link>
                <p className="kz-type-caption mt-0.5 truncate text-[var(--text-secondary)]">
                    {rating.kind === 'rated' ? <span className="kz-tabular font-medium text-[var(--text-primary)]">★ {rating.label}</span> : null}
                    {rating.kind === 'rated' && line ? ' · ' : null}
                    {line}
                </p>
                {!item.bookable ? (
                    <p className="kz-type-caption mt-0.5 text-[var(--text-muted)]" data-testid="favorite-unavailable">{t('favorites.unavailable')}</p>
                ) : null}
            </div>
            {bookHref ? (
                <Link href={bookHref} className={buttonStyles({ variant: 'outline', className: 'shrink-0' })} data-testid="favorite-book">
                    {t('favorites.book')}
                </Link>
            ) : null}
            <FavoriteHeart branchId={item.branchId} name={item.business.name} testId="favorite-remove" />
        </li>
    );
}

/** «Избранное» of the cabinet: the full list (CONTRACT §5A). */
export function FavoritesList() {
    const { t } = useLanguage();
    const { state, visible, reload } = useFavoritesList();

    if (state.kind === 'loading') {
        return (
            <div className="space-y-2" aria-busy="true" data-testid="favorites-loading">
                {[0, 1, 2].map((index) => <Skeleton key={index} className="h-[72px] w-full rounded-[var(--radius-card)]" />)}
            </div>
        );
    }
    if (state.kind === 'off') {
        return <div data-testid="favorites-off"><EmptyState title={t('favorites.title')} /></div>;
    }
    if (state.kind === 'anon') {
        return <EmptyState title={t('favorites.title')} description={t('favorites.signIn')} />;
    }
    if (state.kind === 'error') {
        return (
            <div role="alert" data-testid="favorites-error">
                <EmptyState
                    title={t('favorites.loadError')}
                    description={t('common.loadFailed.message')}
                    action={<button type="button" onClick={reload} className={buttonStyles({ variant: 'outline' })}>{t('common.loadFailed.retry')}</button>}
                />
            </div>
        );
    }
    if (visible.length === 0) {
        return (
            <div data-testid="favorites-empty">
                <EmptyState
                    title={t('favorites.emptyTitle')}
                    description={t('favorites.empty')}
                    action={<Link href="/" className={buttonStyles({ variant: 'outline' })}>{t('favorites.emptyAction')}</Link>}
                />
            </div>
        );
    }
    return (
        <ul className="space-y-2" data-testid="favorites-list">
            {visible.map((item) => <FavoriteRow key={item.branchId} item={item} />)}
        </ul>
    );
}

/** A card of the home block: thumb, name, branch line; the card opens the booking (or is grey). */
function FavoriteTile({ item }: { item: FavoriteItem }) {
    const { t } = useLanguage();
    const bookHref = favoriteBookingHref(item);
    const line = branchLine(item);
    const body = (
        <>
            <SalonThumb name={item.business.name} coverUrl={item.business.coverUrl} logoUrl={item.business.logoUrl} size={48} />
            <span className="kz-type-body-strong mt-2 line-clamp-2 break-words text-[var(--text-primary)]">{item.business.name}</span>
            <span className="kz-type-caption mt-0.5 line-clamp-1 text-[var(--text-secondary)]">
                {item.bookable ? line || t('favorites.book') : t('favorites.unavailable')}
            </span>
        </>
    );
    return (
        <li className={clsx('relative w-40 shrink-0 snap-start', !item.bookable && 'opacity-60')} data-testid="favorite-tile">
            {bookHref ? (
                <Link href={bookHref} className="kz-press flex h-full flex-col rounded-[var(--radius-card)] bg-[var(--surface-card)] p-3 pr-10 hover:shadow-[inset_0_0_0_1px_var(--border-default)]">
                    {body}
                </Link>
            ) : (
                <div className="flex h-full flex-col rounded-[var(--radius-card)] bg-[var(--surface-card)] p-3 pr-10">{body}</div>
            )}
            <FavoriteHeart branchId={item.branchId} name={item.business.name} className="absolute right-0 top-0" testId="favorite-tile-heart" />
        </li>
    );
}

export const FAVORITES_HOME_LIMIT = 6;

/**
 * «Избранное» on home (CONTRACT §5A): signed-in with at least one salon — the first 6 in a row that
 * scrolls sideways, «Все» → the cabinet list. Nothing otherwise (signed out, off, failed, empty).
 */
export function FavoritesHomeBlock({ signedIn }: { signedIn: boolean }) {
    const { t } = useLanguage();
    const { state, visible } = useFavoritesList(signedIn);
    if (!signedIn || state.kind !== 'ok' || visible.length === 0) return null;
    return (
        <section aria-labelledby="home-favorites-title" data-testid="home-favorites">
            <div className="mb-2 flex items-center justify-between gap-3">
                <h2 id="home-favorites-title" className="kz-type-headline text-[var(--text-primary)]">{t('favorites.title')}</h2>
                <Link href="/cabinet/favorites" className="kz-type-button inline-flex min-h-11 items-center text-[var(--accent-text)] underline-offset-4 hover:underline">
                    {t('favorites.all')}
                </Link>
            </div>
            <ul className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1">
                {visible.slice(0, FAVORITES_HOME_LIMIT).map((item) => <FavoriteTile key={item.branchId} item={item} />)}
            </ul>
        </section>
    );
}
