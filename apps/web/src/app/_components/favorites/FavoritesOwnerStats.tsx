'use client';

import type { BusinessFavoriteStats } from '@shared-client/favorites';
import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { plural, suppliesFetch as apiFetch, type SuppliesLocale } from '@/lib/supplies/suppliesView';

type Translate = (key: string, fallback?: string) => string;

/** «В избранном у 3 клиентов» / «Пока ни у кого в избранном» (favorites CONTRACT §5A, owner). */
export function favoritesOwnerText(total: number, t: Translate, locale: string): string {
    if (total <= 0) return t('favorites.owner.none');
    const pluralLocale: SuppliesLocale = locale === 'ky' || locale === 'en' ? locale : 'ru';
    return plural(t, pluralLocale, 'favorites.owner.count', total);
}

/**
 * GET /api/dashboard/favorites for the current business: null while loading, when the feature is off
 * (503) or the read failed — the counts are a hint, never an error on the page.
 */
export function useBusinessFavoriteStats(enabled = true): BusinessFavoriteStats | null {
    const [stats, setStats] = useState<BusinessFavoriteStats | null>(null);
    useEffect(() => {
        if (!enabled) return;
        let alive = true;
        void apiFetch<BusinessFavoriteStats>('/api/dashboard/favorites').then((result) => {
            if (!alive || !result.ok || typeof result.data?.total !== 'number') return;
            setStats({ total: result.data.total, branches: Array.isArray(result.data.branches) ? result.data.branches : [] });
        });
        return () => {
            alive = false;
        };
    }, [enabled]);
    return stats;
}

/**
 * The dashboard home line. `total` comes from the home data (`favoritesTotal`: null = off or failed →
 * nothing); without it (undefined) the line reads the dashboard route itself.
 */
export function FavoritesOwnerHomeStat({ total }: { total?: number | null }) {
    const { t, locale } = useLanguage();
    const fetched = useBusinessFavoriteStats(total === undefined);
    const value = total === undefined ? fetched?.total ?? null : total;
    if (value === null) return null;
    return (
        <p className="type-caption rounded-xl border border-[var(--border-subtle,#e5e7eb)] px-4 py-3 text-[var(--text-secondary)]" data-testid="favorites-owner-stat">
            {favoritesOwnerText(value, t as Translate, locale)}
        </p>
    );
}
