'use client';

import { clsx } from 'clsx';
import { CircleUser } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { BusinessEntryLinks } from './BusinessEntryLinks';
import { SignOutButton } from './SignOutButton';
import { useLanguage } from './i18n/LanguageProvider';

import Link from '@/components/ui/IntentLink';
import { onAuthChange } from '@/lib/browserSession';
import type { ShellAccount, ShellRoles } from '@/lib/shellAccount';

type RoleAndBusinessSwitcherProps = {
    /** The signed-in account as the server rendered it; null when signed out. */
    account: ShellAccount | null;
    /** Close the surrounding menu (the burger) after a navigation. */
    onNavigate?: () => void;
};

export type CabinetLink = {
    href: '/dashboard' | '/administrator' | '/staff' | '/cabinet' | '/admin';
    label: string;
};

type Translate = ReturnType<typeof useLanguage>['t'];

export function matchesCabinet(pathname: string, href: CabinetLink['href']) {
    return pathname === href || pathname.startsWith(`${href}/`);
}

/** Owners, staff and admins: the entries to start one are not offered in their menus (the profile keeps them). */
export function hasWorkspace(roles: ShellRoles): boolean {
    return Boolean(roles.hasDashboard || roles.hasAdministrator || roles.hasStaff || roles.hasAdmin);
}

/** The cabinets an account can open, in the header's order. */
export function cabinetLinksFor(roles: ShellRoles, t: Translate): CabinetLink[] {
    const links: CabinetLink[] = [];
    if (roles.hasDashboard) links.push({ href: '/dashboard', label: t('header.businessCabinet', 'Бизнес') });
    if (roles.hasAdministrator) links.push({ href: '/administrator', label: t('header.administratorCabinet', 'Кабинет администратора') });
    if (roles.hasStaff) links.push({ href: '/staff', label: t('header.staffCabinet', 'Работа') });
    if (roles.hasCabinet) links.push({ href: '/cabinet', label: t('header.myBookings', 'Мои записи') });
    if (roles.hasAdmin) links.push({ href: '/admin', label: t('header.adminPanel', 'Админ-панель') });
    return links;
}

/**
 * Hides the account's cabinets as soon as another account signs in or this one signs out. The server
 * renders the header for one account (it remounts per account after AuthStatusUpdater refreshes).
 */
function useSessionChanged(accountId: string | null, onChange: () => void) {
    const [changed, setChanged] = useState(false);
    const onChangeRef = useRef(onChange);
    useEffect(() => {
        onChangeRef.current = onChange;
    });
    useEffect(() => {
        if (!accountId) return;
        return onAuthChange((event, session) => {
            if (event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') return;
            if ((session?.user?.id ?? null) === accountId) return;
            onChangeRef.current();
            setChanged(true);
        });
    }, [accountId]);
    return changed;
}

/**
 * The desktop account menu (client design §4.7): the trigger names the cabinet the visitor is in
 * (or the account), the menu lists the account's cabinets and «Выйти». Staff and owner entries live
 * here as plain items, not as buttons in the header.
 */
export function RoleAndBusinessSwitcher({ account, onNavigate }: RoleAndBusinessSwitcherProps) {
    const { t } = useLanguage();
    const pathname = usePathname();
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const sessionChanged = useSessionChanged(account?.userId ?? null, () => setIsOpen(false));

    useEffect(() => {
        if (!isOpen) return;

        const handleClickOutside = (event: MouseEvent | TouchEvent) => {
            const container = containerRef.current;
            if (container && event.target instanceof Node && !container.contains(event.target)) {
                setIsOpen(false);
            }
        };

        const handleEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setIsOpen(false);
                if (containerRef.current?.contains(document.activeElement)) triggerRef.current?.focus();
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('touchstart', handleClickOutside);
        document.addEventListener('keydown', handleEscape);

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('touchstart', handleClickOutside);
            document.removeEventListener('keydown', handleEscape);
        };
    }, [isOpen]);

    if (!account || sessionChanged) return null;

    const { roles } = account;
    const cabinetLinks = cabinetLinksFor(roles, t);
    // «Мои записи» has its own header link, so inside it the trigger names the account, not the cabinet again.
    const currentCabinet = cabinetLinks.find((link) => link.href !== '/cabinet' && matchesCabinet(pathname, link.href));
    let controlLabel = currentCabinet?.label ?? account.label ?? t('header.account');
    if (!currentCabinet) {
        if (roles.hasAdmin) controlLabel = t('header.roleBusiness.admin');
        else if (roles.hasDashboard) controlLabel = t('header.roleBusiness.owner');
        else if (roles.hasAdministrator) controlLabel = t('header.roleBusiness.administrator', 'Администратор');
        else if (roles.hasStaff) controlLabel = t('header.roleBusiness.staff');
    }

    const handleNavigate = () => {
        setIsOpen(false);
        onNavigate?.();
    };

    return (
        <div className="relative" ref={containerRef}>
            <button
                ref={triggerRef}
                type="button"
                onClick={() => setIsOpen((previous) => !previous)}
                className="kz-select inline-flex min-h-11 max-w-[14rem] items-center gap-2 rounded-[var(--radius-control)] px-3 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                aria-expanded={isOpen}
                aria-haspopup="menu"
            >
                {/* The person says «account»: the label alone reads as a link to the cabinet it names. */}
                <CircleUser aria-hidden="true" className="h-5 w-5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.8} />
                <span className="truncate">{controlLabel}</span>
                <svg
                    aria-hidden="true"
                    className={clsx('h-4 w-4 shrink-0 text-[var(--text-secondary)] transition-transform duration-[var(--motion-base)]', isOpen && 'rotate-180')}
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                >
                    <path d="M6 8l4 4 4-4" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                </svg>
            </button>

            {isOpen ? (
                <div
                    role="menu"
                    className="kz-sheet-in absolute right-0 z-[120] mt-2 w-72 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-default)] bg-[var(--surface-card)]"
                >
                    <div className="border-b border-[var(--border-subtle)] px-4 py-3">
                        <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                            {account.label ?? t('header.account')}
                        </p>
                        {cabinetLinks.length > 1 ? (
                            <p className="type-caption mt-0.5 text-[var(--text-secondary)]">
                                {t('header.roleBusiness.captionRoles')}
                            </p>
                        ) : null}
                    </div>

                    <div className="p-1.5">
                        {cabinetLinks.map((link) => {
                            const active = matchesCabinet(pathname, link.href);
                            return (
                                <Link
                                    key={link.href}
                                    href={link.href}
                                    role="menuitem"
                                    aria-current={active ? 'page' : undefined}
                                    onClick={handleNavigate}
                                    className={clsx(
                                        'kz-select flex min-h-11 items-center justify-between gap-3 rounded-[var(--radius-control)] px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
                                        active
                                            ? 'bg-[var(--selected-fill)] font-semibold text-[var(--text-primary)]'
                                            : 'text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)]',
                                    )}
                                >
                                    <span>{link.label}</span>
                                    {active ? <CheckIcon /> : null}
                                </Link>
                            );
                        })}
                    </div>

                    {hasWorkspace(roles) ? null : (
                        <div className="border-t border-[var(--border-subtle)] p-1.5">
                            <BusinessEntryLinks role="menuitem" onNavigate={handleNavigate} />
                        </div>
                    )}

                    <div className="border-t border-[var(--border-subtle)] p-1.5">
                        <Link href="/help" role="menuitem" onClick={handleNavigate} className="kz-select flex min-h-11 w-full items-center gap-2 rounded-[var(--radius-control)] px-3 text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
                            {t('footer.help', 'Помощь')}
                        </Link>
                        <SignOutButton
                            role="menuitem"
                            onAction={() => setIsOpen(false)}
                            className="kz-select flex min-h-11 w-full items-center gap-2 rounded-[var(--radius-control)] px-3 text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        />
                    </div>
                </div>
            ) : null}
        </div>
    );
}

/** The same cabinets as a plain list, for the burger menu below 1024 px. */
export function CabinetLinkList({ account, onNavigate }: { account: ShellAccount; onNavigate?: () => void }) {
    const { t } = useLanguage();
    const pathname = usePathname();
    const sessionChanged = useSessionChanged(account.userId, () => undefined);
    if (sessionChanged) return null;

    return (
        <ul className="space-y-1">
            {cabinetLinksFor(account.roles, t).map((link) => {
                const active = matchesCabinet(pathname, link.href);
                return (
                    <li key={link.href}>
                        <Link
                            href={link.href}
                            aria-current={active ? 'page' : undefined}
                            onClick={onNavigate}
                            className={clsx(
                                'kz-select flex min-h-12 items-center justify-between gap-3 rounded-[var(--radius-control)] px-3 text-[15px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]',
                                active
                                    ? 'bg-[var(--selected-fill)] font-semibold text-[var(--text-primary)]'
                                    : 'text-[var(--text-primary)] hover:bg-[var(--surface-raised)]',
                            )}
                        >
                            <span>{link.label}</span>
                            {active ? <CheckIcon /> : null}
                        </Link>
                    </li>
                );
            })}
        </ul>
    );
}

function CheckIcon() {
    return (
        <svg className="h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor">
            <path d="M5 10.5l3.2 3.2L15 7" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}
