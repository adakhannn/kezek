import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { FavoritesList } from '@/app/_components/favorites/FavoritesList';
import { FavoritesRoot } from '@/app/_components/favorites/FavoritesRoot';
import { getT } from '@/app/_components/i18n/server';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    return { title: t('favorites.title'), robots: { index: false, follow: false } };
}

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * «Избранное» of the client cabinet (favorites CONTRACT §5A): every saved branch, «Записаться» for the
 * bookable ones, a grey «Больше не принимает записи» row otherwise, the heart to remove. With
 * FAVORITES_ENABLED off the list answers 503 and the page shows only its title (the tab is hidden).
 */
export default async function FavoritesPage() {
    const supabase = await createSupabaseServerClient();
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user?.id) {
        redirect('/auth/sign-in?redirect=%2Fcabinet%2Ffavorites');
    }
    const t = await getT();
    return (
        <div className="space-y-4">
            <div>
                <h1 className="kz-type-title text-[var(--text-primary)]">{t('favorites.title')}</h1>
                <p className="kz-type-body mt-1 text-[var(--text-secondary)]">{t('favorites.cabinetHint')}</p>
            </div>
            <FavoritesList />
            <FavoritesRoot />
        </div>
    );
}
