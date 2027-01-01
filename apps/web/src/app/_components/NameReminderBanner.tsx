'use client';

import { usePathname } from 'next/navigation';
import { useState } from 'react';

import { useLanguage } from './i18n/LanguageProvider';

import Link from '@/components/ui/IntentLink';

/**
 * Висящее уведомление, напоминающее пользователю заполнить имя. Показывать ли его, решает сервер
 * (ReminderBanners); внутри личного кабинета, на странице после QR ресепшена, в приглашении мастера и в заявках для бизнеса, где имя и заполняют, баннер скрыт.
 * В кабинете мастера тоже: там его имя берётся из карточки, которую завёл владелец.
 */
export function NameReminderBanner() {
    const pathname = usePathname();
    if (pathname === '/cabinet' || pathname === '/invite' || pathname === '/staff' || ['/cabinet/', '/q/', '/business/', '/staff/'].some((section) => pathname.startsWith(section))) return null;
    return <DismissibleNameReminderBanner key={pathname} onFacade={pathname === '/'} />;
}

function DismissibleNameReminderBanner({ onFacade }: { onFacade: boolean }) {
    const { t } = useLanguage();
    const [show, setShow] = useState(true);
    if (!show) return null;

    return (
        // On the home page it stands between the two parts of the violet front.
        <section
            data-facade={onFacade || undefined}
            className={onFacade ? undefined : 'border-b border-[var(--border-subtle)] bg-[var(--surface-page)]'}
            aria-labelledby="name-reminder-title"
        >
            <div className="kz-on-facade mx-auto flex w-full max-w-7xl items-center gap-3 px-4 py-2 sm:px-6 lg:px-8">
                <svg className="h-5 w-5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 14a7 7 0 0 0-7 7h14a7 7 0 0 0-7-7Z" />
                </svg>
                <h2
                    id="name-reminder-title"
                    className="min-w-0 flex-1 text-sm text-[var(--text-primary)] max-sm:line-clamp-2 sm:truncate"
                    title={t('common.nameReminder.message', 'В профиле нет вашего имени')}
                >
                    {t('common.nameReminder.message', 'В профиле нет вашего имени')}
                </h2>
                <Link
                    href="/cabinet/profile"
                    className="inline-flex min-h-11 shrink-0 items-center rounded-[var(--radius-control)] px-3 text-sm font-semibold text-[var(--accent-text)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                >
                    {t('common.nameReminder.action', 'Указать имя')}
                </Link>
                <button
                    type="button"
                    onClick={() => setShow(false)}
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    aria-label={t('common.close', 'Закрыть')}
                >
                    <svg className="h-5 w-5" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                </button>
            </div>
        </section>
    );
}
