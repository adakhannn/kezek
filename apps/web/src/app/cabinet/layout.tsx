// apps/web/src/app/cabinet/layout.tsx
'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { CabinetOtherRolesBanner } from './components/CabinetOtherRolesBanner';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

const tabClass = (active: boolean) =>
    `inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-[var(--radius-control)] px-4 text-[15px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
        active
            ? 'bg-[var(--surface-card)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
    }`;

/**
 * The client's cabinet (client design §4.6): two tabs, «Мои записи» and «Профиль», on the page
 * surface. The access to staff and business cabinets is offered on the profile, not above the list.
 */
export default function CabinetLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const { t } = useLanguage();
    const onBookings = pathname === '/cabinet/bookings' || pathname === '/cabinet';
    const onProfile = pathname === '/cabinet/profile';

    return (
        <div className="min-h-screen">
            <div className="mx-auto max-w-[40rem] px-4 py-6 sm:py-8">
                <nav className="mb-6 flex gap-1 rounded-[var(--radius-card)] bg-[var(--surface-raised)] p-1" aria-label={t('cabinet.nav.label', 'Кабинет')}>
                    <Link href="/cabinet/bookings" className={tabClass(onBookings)} aria-current={onBookings ? 'page' : undefined}>
                        {t('cabinet.nav.bookings', 'Мои записи')}
                    </Link>
                    <Link href="/cabinet/profile" className={tabClass(onProfile)} aria-current={onProfile ? 'page' : undefined}>
                        {t('cabinet.nav.profile', 'Профиль')}
                    </Link>
                </nav>
                {onProfile ? <CabinetOtherRolesBanner /> : null}

                {children}
            </div>
        </div>
    );
}
