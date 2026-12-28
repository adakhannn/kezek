'use client';

import { clsx } from 'clsx';
import { CalendarCheck, House, Store } from 'lucide-react';
import { usePathname } from 'next/navigation';

import { BUSINESS_PAGE_HREF } from './businessLinks';
import { useLanguage } from './i18n/LanguageProvider';

import Link from '@/components/ui/IntentLink';
import { LinkIcon } from '@/components/ui/LinkPendingIndicator';
import type { ShellRoles } from '@/lib/shellAccount';

/** The last place: «Для бизнеса», or the cabinet of who already works here. */
function workPlace(roles: ShellRoles | null) {
    if (roles?.hasDashboard) return { href: '/dashboard', label: 'cabinet.forBusiness.dashboard' } as const;
    if (roles?.hasAdministrator) return { href: '/administrator', label: 'cabinet.forBusiness.staff' } as const;
    if (roles?.hasStaff) return { href: '/staff', label: 'cabinet.forBusiness.staff' } as const;
    return { href: BUSINESS_PAGE_HREF, label: 'cabinet.forBusiness.title' } as const;
}

/**
 * The bar at the bottom of a phone (direction §5.1): the home page, the client's bookings and the entrance for businesses, one tap away.
 * On those pages only: a salon page and the booking have their own button at that place. The cabinets of work have their own bar.
 * globals.css leaves room for it under the footer by `data-phone-bar`.
 */
export function PhoneBar({ roles }: { roles: ShellRoles | null }) {
    const { t } = useLanguage();
    const pathname = usePathname();
    const inCabinet = pathname === '/cabinet' || pathname.startsWith('/cabinet/');
    if (pathname !== '/' && pathname !== BUSINESS_PAGE_HREF && !inCabinet) return null;

    const work = workPlace(roles);
    const places = [
        { href: '/', label: t('header.home'), Icon: House, current: pathname === '/' },
        { href: '/cabinet/bookings', label: t('header.bar.bookings'), Icon: CalendarCheck, current: inCabinet },
        { href: work.href, label: t(work.label), Icon: Store, current: pathname === work.href },
    ];
    return (
        <nav
            data-phone-bar
            aria-label={t('header.sections')}
            className="fixed inset-x-0 bottom-0 z-[89] grid grid-cols-3 border-t border-[var(--border-subtle)] bg-[var(--surface-page)] px-2 pb-[calc(0.25rem+env(safe-area-inset-bottom))] pt-1 lg:hidden print:hidden"
        >
            {places.map(({ href, label, Icon, current }) => (
                <Link
                    key={href}
                    href={href}
                    aria-current={current ? 'page' : undefined}
                    className={clsx(
                        'kz-select flex min-h-14 min-w-0 flex-col items-center justify-center gap-0.5 rounded-[var(--radius-control)] text-xs has-[[data-opening]]:text-[var(--free)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]',
                        current ? 'font-semibold text-[var(--free)]' : 'font-medium text-[var(--text-secondary)]',
                    )}
                >
                    <span className="grid h-[22px] w-[22px] place-items-center">
                        <LinkIcon><Icon aria-hidden="true" className="h-[22px] w-[22px]" strokeWidth={1.8} /></LinkIcon>
                    </span>
                    <span className="max-w-full truncate">{label}</span>
                </Link>
            ))}
        </nav>
    );
}
