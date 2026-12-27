'use client';

import { CircleHelp } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { BusinessEntryLinks } from './BusinessEntryLinks';
import { CabinetLinkList } from './RoleAndBusinessSwitcher';
import { SignInButton } from './SignInButton';
import { SignOutButton } from './SignOutButton';
import { useLanguage } from './i18n/LanguageProvider';

import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { hasWorkspace, type ShellAccount } from '@/lib/shellAccount';

type MobileHeaderMenuProps = {
    /** The signed-in account as the server rendered it; null when signed out. */
    account: ShellAccount | null;
};

/** The burger below 1024 px: the account's cabinets, «Для бизнеса» for who has no workspace yet, «Помощь», «Войти» or «Выйти» (client design §4.7). */
export function MobileHeaderMenu({ account }: MobileHeaderMenuProps) {
    const pathname = usePathname();
    return <MobileHeaderMenuContent key={pathname} account={account} />;
}

function MobileHeaderMenuContent({ account }: MobileHeaderMenuProps) {
    const [isOpen, setIsOpen] = useState(false);
    const { t } = useLanguage();
    const containerRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!isOpen) return;

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setIsOpen(false);
            }
        };

        // The language menu beside the burger opens over the same area: only one is open at a time.
        const onPointerDown = (event: MouseEvent | TouchEvent) => {
            if (event.target instanceof Node && !containerRef.current?.contains(event.target)) setIsOpen(false);
        };

        document.addEventListener('keydown', onKeyDown);
        document.addEventListener('mousedown', onPointerDown);
        document.addEventListener('touchstart', onPointerDown);
        return () => {
            document.removeEventListener('keydown', onKeyDown);
            document.removeEventListener('mousedown', onPointerDown);
            document.removeEventListener('touchstart', onPointerDown);
        };
    }, [isOpen]);

    const close = () => setIsOpen(false);

    return (
        <div ref={containerRef}>
            <button
                type="button"
                onClick={() => setIsOpen((prev) => !prev)}
                className="kz-on-facade kz-press inline-flex h-11 w-11 items-center justify-center rounded-[var(--radius-control)] text-[var(--text-primary)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                aria-label={t('header.menu', 'Меню')}
                aria-expanded={isOpen}
            >
                <svg className="h-6 w-6" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    {isOpen ? (
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M6 18L18 6M6 6l12 12" />
                    ) : (
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M4 7h16M4 12h16M4 17h16" />
                    )}
                </svg>
            </button>

            {isOpen ? (
                <>
                    <button
                        type="button"
                        aria-label={t('common.close', 'Закрыть')}
                        className="kz-fade-in fixed inset-0 top-16 z-[105] bg-[var(--surface-overlay)] lg:hidden"
                        onClick={close}
                    />

                    <div className="kz-sheet-in absolute inset-x-0 top-16 z-[120] max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain border-b border-[var(--border-subtle)] bg-[var(--surface-card)] lg:hidden">
                        <div className="mx-auto w-full max-w-7xl space-y-5 px-4 py-4 sm:px-6">
                            {account ? (
                                <section className="space-y-2">
                                    <p className="truncate px-3 text-sm font-semibold text-[var(--text-primary)]">
                                        {account.label || t('header.account', 'Аккаунт')}
                                    </p>
                                    <CabinetLinkList account={account} onNavigate={close} />
                                </section>
                            ) : null}

                            {account && !hasWorkspace(account.roles) ? <ForBusiness onNavigate={close} /> : null}

                            {account ? <HelpRow onNavigate={close} /> : null}

                            <div className={account ? 'border-t border-[var(--border-subtle)] pt-4' : undefined}>
                                {account ? (
                                    <SignOutButton
                                        onAction={close}
                                        className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })}
                                    />
                                ) : (
                                    <SignInButton
                                        onClick={close}
                                        className={buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true })}
                                    />
                                )}
                            </div>

                            {account ? null : <ForBusiness onNavigate={close} />}
                            {account ? null : <HelpRow onNavigate={close} />}
                        </div>
                    </div>
                </>
            ) : null}
        </div>
    );
}

/** The guides of every role (docs/HELP.md). */
function HelpRow({ onNavigate }: { onNavigate: () => void }) {
    const { t } = useLanguage();
    return (
        <div className="border-t border-[var(--border-subtle)] pt-2">
            <Link
                href="/help"
                onClick={onNavigate}
                className="kz-select flex min-h-11 items-center gap-3 rounded-[var(--radius-control)] px-3 text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
                <CircleHelp aria-hidden="true" className="h-5 w-5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.8} />
                {t('footer.help', 'Помощь')}
            </Link>
        </div>
    );
}

function ForBusiness({ onNavigate }: { onNavigate: () => void }) {
    const { t } = useLanguage();
    return (
        <section className="border-t border-[var(--border-subtle)] pt-4">
            <p className="px-3 pb-1 text-[13px] font-semibold text-[var(--text-secondary)]">{t('cabinet.forBusiness.title', 'Для бизнеса')}</p>
            <BusinessEntryLinks onNavigate={onNavigate} />
        </section>
    );
}
