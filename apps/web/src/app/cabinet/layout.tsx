// apps/web/src/app/cabinet/layout.tsx
'use client';

import { usePathname } from 'next/navigation';

import { useFavorites } from '@/app/_components/favorites/favoritesStore';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';

const tabClass = (active: boolean) =>
    `inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-[var(--radius-control)] px-4 text-[15px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
        active
            ? 'bg-[var(--surface-card)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
    }`;

/**
 * The client's cabinet (client design §4.6): «Мои записи», «Избранное» (only while the feature is on,
 * favorites CONTRACT §5A) and «Профиль», on the page surface. Staff and business cabinets are offered
 * by «Для бизнеса» at the end of the profile.
 */
export default function CabinetLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const { t } = useLanguage();
    const onBookings = pathname === '/cabinet/bookings' || pathname === '/cabinet';
    const onProfile = pathname === '/cabinet/profile';
    const onFavorites = pathname === '/cabinet/favorites';
    const favorites = useFavorites();

    return (
        <div className="min-h-screen">
            <div className="mx-auto max-w-[40rem] px-4 py-6 sm:py-8">
                <nav className="mb-6 flex gap-1 rounded-[var(--radius-card)] bg-[var(--surface-raised)] p-1" aria-label={t('cabinet.nav.label', 'Кабинет')}>
                    <Link href="/cabinet/bookings" className={tabClass(onBookings)} aria-current={onBookings ? 'page' : undefined}>
                        {t('cabinet.nav.bookings', 'Мои записи')}
                    </Link>
                    {favorites.status === 'ready' || onFavorites ? (
                        <Link href="/cabinet/favorites" className={tabClass(onFavorites)} aria-current={onFavorites ? 'page' : undefined} data-testid="cabinet-tab-favorites">
                            {t('favorites.title')}
                        </Link>
                    ) : null}
                    <Link href="/cabinet/profile" className={tabClass(onProfile)} aria-current={onProfile ? 'page' : undefined}>
                        {t('cabinet.nav.profile', 'Профиль')}
                    </Link>
                </nav>
                {children}
            </div>
        </div>
    );
}
