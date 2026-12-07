'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

import { CabinetLinkList } from './RoleAndBusinessSwitcher';
import { SignInButton } from './SignInButton';
import { SignOutButton } from './SignOutButton';
import { useLanguage } from './i18n/LanguageProvider';
import { LanguageSwitcher } from './i18n/LanguageSwitcher';

import { buttonStyles } from '@/components/ui/buttonStyles';
import type { ShellAccount } from '@/lib/shellAccount';

type MobileHeaderMenuProps = {
    /** The signed-in account as the server rendered it; null when signed out. */
    account: ShellAccount | null;
};

/** The burger below 1024 px: language, the account's cabinets, «Войти» or «Выйти» (client design §4.7). */
export function MobileHeaderMenu({ account }: MobileHeaderMenuProps) {
    const pathname = usePathname();
    return <MobileHeaderMenuContent key={pathname} account={account} />;
}

function MobileHeaderMenuContent({ account }: MobileHeaderMenuProps) {
    const [isOpen, setIsOpen] = useState(false);
    const { t } = useLanguage();

    useEffect(() => {
        if (!isOpen) return;

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setIsOpen(false);
            }
        };

        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [isOpen]);

    const close = () => setIsOpen(false);

    return (
        <>
            <button
                type="button"
                onClick={() => setIsOpen((prev) => !prev)}
                className="kz-press inline-flex h-11 w-11 items-center justify-center rounded-[var(--radius-control)] text-[var(--text-primary)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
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
                        className="kz-fade-in fixed inset-0 top-16 z-[105] bg-black/50 lg:hidden"
                        onClick={close}
                    />

                    <div className="kz-sheet-in absolute inset-x-0 top-16 z-[120] max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain border-b border-[var(--border-subtle)] bg-[var(--surface-page)] shadow-[var(--shadow-lg)] lg:hidden">
                        <div className="mx-auto w-full max-w-7xl space-y-5 px-4 py-4 sm:px-6">
                            {account ? (
                                <section className="space-y-2">
                                    <p className="truncate px-3 text-sm font-semibold text-[var(--text-primary)]">
                                        {account.label || t('header.account', 'Аккаунт')}
                                    </p>
                                    <CabinetLinkList account={account} onNavigate={close} />
                                </section>
                            ) : null}

                            <section className="flex items-center justify-between gap-3 px-3">
                                <p className="text-sm text-[var(--text-secondary)]">{t('header.language', 'Язык')}</p>
                                <LanguageSwitcher onLanguageChange={close} />
                            </section>

                            <div className="border-t border-[var(--border-subtle)] pt-4">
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
                        </div>
                    </div>
                </>
            ) : null}
        </>
    );
}
