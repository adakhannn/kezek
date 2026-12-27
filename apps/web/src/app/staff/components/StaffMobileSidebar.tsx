'use client';

import { usePathname } from 'next/navigation';
import { useMemo, useState } from 'react';

import { StaffBusinessSwitcher } from '../StaffBusinessChooser';
import { useStaffFinanceOn } from '../staffSelectionContext';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { WorkspaceNavItem, WorkspaceSidebarShell } from '@/app/_components/workspace/WorkspaceNavigation';
import type { StaffOptionLabel } from '@/lib/staffSelection';

/** suppliesEnabled: the deployment has «Закупки» and the owner keeps the section on; off, the item is not shown. */
export function StaffMobileSidebar({ staffId, staffOptions = [], suppliesEnabled = false }: { staffId: string; staffOptions?: StaffOptionLabel[]; suppliesEnabled?: boolean }) {
    const pathname = usePathname();
    const { t } = useLanguage();
    const financeOn = useStaffFinanceOn();
    const [isOpen, setIsOpen] = useState(false);
    const [previousPathname, setPreviousPathname] = useState(pathname);

    if (previousPathname !== pathname) {
        setPreviousPathname(pathname);
        setIsOpen(false);
    }

    const navItems = useMemo<WorkspaceNavItem[]>(
        () => [
            {
                href: '/staff',
                label: t('staff.nav.home', 'Главная'),
                mobilePrimary: true,
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                    </svg>
                ),
                match: (currentPath) => currentPath === '/staff' || currentPath === '/staff/',
            },
            {
                href: '/staff/bookings',
                label: t('staff.nav.bookings', 'Записи'),
                mobileLabel: t('staff.nav.bookingsShort'),
                mobilePrimary: true,
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                    </svg>
                ),
            },
            {
                href: '/staff/schedule',
                label: t('staff.nav.schedule', 'График'),
                mobilePrimary: true,
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                ),
            },
            // Next to «График», where the masters pick their days off.
            ...(suppliesEnabled ? [{
                href: '/staff/supplies',
                label: t('supplies.title'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.3 2.3c-.6.6-.2 1.7.7 1.7H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
                    </svg>
                ),
            } satisfies WorkspaceNavItem] : []),
            ...(financeOn ? [{
                href: '/staff/finance',
                label: t('staff.nav.finance', 'Смена'),
                mobilePrimary: true,
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h4v11H3zM10 3h4v18h-4zM17 8h4v13h-4z" />
                    </svg>
                ),
            } satisfies WorkspaceNavItem] : []),
            {
                href: '/help/master',
                label: t('footer.help', 'Помощь'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.23 9c.55-1.17 2.03-2 3.77-2 2.21 0 4 1.34 4 3 0 1.4-1.28 2.58-3 2.9-.55.1-1 .55-1 1.1m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                ),
            },
        ],
        [t, suppliesEnabled, financeOn],
    );

    // A master of several businesses sees which one is open and can switch (ARCH-02).
    const currentBusinessName = staffOptions.find((option) => option.staffId === staffId)?.businessName?.trim();

    return (
        <WorkspaceSidebarShell
            title={t('staff.cabinet.title', 'Работа')}
            subtitle={currentBusinessName}
            headerSlot={staffOptions.length > 1 ? <StaffBusinessSwitcher options={staffOptions} currentStaffId={staffId} /> : undefined}
            badge={t('staff.sidebar.workspaceBadge', 'Staff Workspace')}
            items={navItems}
            pathname={pathname}
            isOpen={isOpen}
            onOpen={() => setIsOpen(true)}
            onClose={() => setIsOpen(false)}
            openLabel={t('staff.sidebar.openMenu', 'Открыть меню')}
            closeLabel={t('staff.sidebar.closeMenu', 'Закрыть меню')}
            navTitle={t('staff.sidebar.navTitle', 'Разделы workspace')}
            moreLabel={t('staff.sidebar.more', 'Ещё')}
        />
    );
}

