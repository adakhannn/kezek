'use client';

import { hiddenSections, sectionVisible, type BusinessSection, type SectionStates } from '@shared-client/sections';
import { usePathname } from 'next/navigation';
import { useMemo, useState } from 'react';

import { BusinessSwitcher } from './BusinessSwitcher';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { WorkspaceNavItem, WorkspaceSidebarShell } from '@/app/_components/workspace/WorkspaceNavigation';

/** The section an item belongs to; an item without one is always in the menu. */
type DashboardNavItem = WorkspaceNavItem & { section?: BusinessSection };

const SECTIONS_SETTINGS_HREF = '/dashboard/settings/sections';

/**
 * sections: what this deployment has and the owner keeps on (docs/BUSINESS_SECTIONS.md). canEditSections: the owner; while
 * something is off the last item says how much is hidden and opens «Разделы».
 */
export function MobileSidebar({ bizId, sections, canEditSections = false, messages = false, reception = false }: {
    bizId: string; sections: SectionStates; canEditSections?: boolean; messages?: boolean; reception?: boolean;
}) {
    const pathname = usePathname();
    const { t } = useLanguage();
    const [isOpen, setIsOpen] = useState(false);
    const [previousPathname, setPreviousPathname] = useState(pathname);

    // Reset the sheet before rendering the next route, without remounting the
    // business switcher (which would refetch its data on every navigation).
    if (previousPathname !== pathname) {
        setPreviousPathname(pathname);
        setIsOpen(false);
    }

    const navItems = useMemo<WorkspaceNavItem[]>(() => {
        const hidden = canEditSections ? hiddenSections(sections).length : 0;
        const items: DashboardNavItem[] = [
            {
                href: '/dashboard',
                label: t('dashboard.nav.home', 'Главная'),
                mobilePrimary: true,
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                    </svg>
                ),
                match: (currentPath) => currentPath === '/dashboard',
            },
            {
                href: '/dashboard/bookings',
                label: t('dashboard.nav.bookings', 'Записи'),
                mobilePrimary: true,
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                    </svg>
                ),
            },
            {
                // Client card step 1: the business's clients and their cards (owners and admins).
                href: '/dashboard/clients',
                label: t('clients.nav', 'Клиенты'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.36-1.86M17 20H7m10 0v-2c0-.66-.13-1.28-.36-1.86M7 20H2v-2a3 3 0 015.36-1.86M7 20v-2c0-.66.13-1.28.36-1.86m0 0a5 5 0 019.28 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                    </svg>
                ),
            },
            ...(messages ? [{
                // Clients who asked for a person in the booking chat (docs/assistant/ASSISTANT.md §v7).
                href: '/dashboard/messages',
                label: t('clientChat.staff.title'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 8h2a2 2 0 012 2v6a2 2 0 01-2 2h-2v4l-4-4H9a2 2 0 01-2-2M15 4H5a2 2 0 00-2 2v6a2 2 0 002 2h2v4l4-4h4a2 2 0 002-2V6a2 2 0 00-2-2z" />
                    </svg>
                ),
            }] : []),
            {
                href: '/dashboard/staff',
                label: t('dashboard.nav.staff', 'Сотрудники'),
                mobileLabel: t('dashboard.nav.staffShort'),
                mobilePrimary: true,
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                    </svg>
                ),
            },
            {
                // «График» of the team (schedule step 5): the week, the day card, closed branch dates.
                href: '/dashboard/schedule',
                label: t('teamSchedule.nav'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                ),
            },
            ...(reception ? [{
                // The tablet of the salon and the day of every master (docs/RECEPTION_DESK.md): for the owner of a business that has it.
                href: '/dashboard/reception',
                label: t('receptionOwner.title'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M7 21h10a2 2 0 002-2V5a2 2 0 00-2-2H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                    </svg>
                ),
            }] : []),
            {
                href: '/dashboard/finance',
                section: 'finance',
                label: t('dashboard.nav.finance', 'Финансы'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h4v11H3zM10 3h4v18h-4zM17 8h4v13h-4z" />
                    </svg>
                ),
            },
            {
                href: '/dashboard/supplies',
                section: 'supplies',
                label: t('supplies.title'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.3 2.3c-.6.6-.2 1.7.7 1.7H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
                    </svg>
                ),
            },
            {
                href: '/dashboard/analytics',
                section: 'reports',
                label: t('dashboard.nav.analytics', 'Отчёты'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                    </svg>
                ),
            },
            {
                href: '/dashboard/assistant',
                section: 'assistant',
                label: t('assistant.nav'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h8M8 14h5m-9 6l2.6-2.6A2 2 0 018 17h10a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v14z" />
                    </svg>
                ),
            },
            {
                href: '/dashboard/role-applications',
                label: t('dashboard.nav.roleApplications', 'Заявки в команду'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                ),
            },
            {
                href: '/dashboard/services',
                label: t('dashboard.nav.services', 'Услуги'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                    </svg>
                ),
            },
            {
                href: '/dashboard/branches',
                label: t('dashboard.nav.branches', 'Филиалы'),
                mobilePrimary: true,
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                    </svg>
                ),
            },
            {
                href: '/dashboard/gift-certificates',
                section: 'gift_certificates',
                label: t('dashboard.nav.giftCertificates', 'Сертификаты'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v13m0-13V6a2 2 0 112 2h-2zm0 0V5.5A2.5 2.5 0 109.5 8H12zm-7 4h14M5 12a2 2 0 110-4h14a2 2 0 110 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7" />
                    </svg>
                ),
            },
            {
                href: '/dashboard/visit-packages',
                section: 'visit_packages',
                label: t('dashboard.nav.visitPackages', 'Пакеты'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                    </svg>
                ),
            },
            {
                href: '/dashboard/settings',
                label: t('dashboard.nav.settings', 'Настройки'),
                match: (currentPath) => currentPath.startsWith('/dashboard/settings') && !(hidden > 0 && currentPath === SECTIONS_SETTINGS_HREF),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM19.4 15a1.7 1.7 0 00.34 1.88l.06.06-2.12 2.12-.06-.06a1.7 1.7 0 00-1.88-.34 1.7 1.7 0 00-1.03 1.56V20.3h-3v-.08a1.7 1.7 0 00-1.03-1.56 1.7 1.7 0 00-1.88.34l-.06.06-2.12-2.12.06-.06A1.7 1.7 0 007.02 15a1.7 1.7 0 00-1.56-1.03H5.4v-3h.06A1.7 1.7 0 007.02 9a1.7 1.7 0 00-.34-1.88l-.06-.06 2.12-2.12.06.06a1.7 1.7 0 001.88.34 1.7 1.7 0 001.03-1.56V3.7h3v.08a1.7 1.7 0 001.03 1.56 1.7 1.7 0 001.88-.34l.06-.06 2.12 2.12-.06.06A1.7 1.7 0 0019.4 9a1.7 1.7 0 001.56 1.03h.04v3h-.04A1.7 1.7 0 0019.4 15z" />
                    </svg>
                ),
            },
            {
                // The owner's side only: masters never reach the business dashboard.
                href: '/dashboard/billing',
                label: t('dashboard.nav.billing', 'Тариф и оплата'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h2m4 0h4M5 6h14a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2z" />
                    </svg>
                ),
            },
            ...(hidden > 0 ? [{
                href: SECTIONS_SETTINGS_HREF,
                label: t('sections.more').replace('{count}', String(hidden)),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 5h6v6H4zM14 5h6v6h-6zM4 15h6v4H4zM17 14v6m-3-3h6" />
                    </svg>
                ),
            }] : []),
            {
                href: '/help/owner',
                label: t('footer.help', 'Помощь'),
                icon: (
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.23 9c.55-1.17 2.03-2 3.77-2 2.21 0 4 1.34 4 3 0 1.4-1.28 2.58-3 2.9-.55.1-1 .55-1 1.1m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                ),
            },
        ];
        return items.filter((item) => !item.section || sectionVisible(sections, item.section));
    }, [t, sections, canEditSections, messages, reception]);

    return (
        <WorkspaceSidebarShell
            title={t('dashboard.sidebar.title', 'Бизнес')}
            badge={t('dashboard.sidebar.workspaceBadge', 'Owner Workspace')}
            items={navItems}
            pathname={pathname}
            isOpen={isOpen}
            onOpen={() => setIsOpen(true)}
            onClose={() => setIsOpen(false)}
            openLabel={t('dashboard.sidebar.openMenu', 'Открыть меню')}
            closeLabel={t('dashboard.sidebar.closeMenu', 'Закрыть меню')}
            navTitle={t('dashboard.sidebar.navTitle', 'Разделы workspace')}
            moreLabel={t('dashboard.sidebar.more', 'Ещё')}
            headerSlot={<BusinessSwitcher serverCurrentBizId={bizId} />}
            desktopStorageKey="kezek.dashboard.sidebar.collapsed"
        />
    );
}

