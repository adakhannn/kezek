'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';

import { useLanguage } from './i18n/LanguageProvider';

const TELEGRAM_REMINDER_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;
const TELEGRAM_REMINDER_STORAGE_PREFIX = 'kezek:telegram-reminder:snoozed-until:';

export function isTelegramReminderSnoozed(value: string | null, now = Date.now()): boolean {
    if (!value) return false;
    const snoozedUntil = Number(value);
    return Number.isFinite(snoozedUntil) && snoozedUntil > now;
}

/** Where a master starts the day: a new booking has to find them, and most of them come here by a link, asked for nothing. */
const isMasterHome = (pathname: string | null) => pathname === '/staff';

/** The pages where a client cares about booking changes, and the home of a master. */
export function isTelegramReminderRoute(pathname: string | null): boolean {
    if (!pathname) return false;
    // «Моя очередь» says itself how the client will be told, and offers the same where nothing reaches them.
    if (pathname === '/cabinet/queue') return false;
    return isMasterHome(pathname) || pathname === '/cabinet' || pathname.startsWith('/cabinet/') || pathname.startsWith('/booking/');
}

function subscribeToStorage(onChange: () => void) {
    window.addEventListener('storage', onChange);
    return () => window.removeEventListener('storage', onChange);
}

function readSnoozed(userId: string): boolean {
    try {
        return isTelegramReminderSnoozed(window.localStorage.getItem(`${TELEGRAM_REMINDER_STORAGE_PREFIX}${userId}`));
    } catch {
        return false; // storage unavailable (private mode): remind
    }
}

/**
 * Висящее уведомление, напоминающее подключить Telegram для уведомлений. Показывать ли его, решает
 * сервер (ReminderBanners); клиент хранит только отложенное напоминание этого аккаунта.
 */
export function TelegramReminderBanner({ userId }: { userId: string }) {
    const { t } = useLanguage();
    const router = useRouter();
    // The snooze lives in this browser's localStorage, so the server render stays hidden.
    const snoozed = useSyncExternalStore(subscribeToStorage, () => readSnoozed(userId), () => true);
    const [dismissed, setDismissed] = useState(false);
    const pathname = usePathname();

    // A compact row on the cabinet, on booking details and on the home of a master, not on the catalog (client design §4.7).
    if (snoozed || dismissed || !isTelegramReminderRoute(pathname)) {
        return null;
    }

    const master = isMasterHome(pathname);
    const handleRemindLater = () => {
        try {
            window.localStorage.setItem(
                `${TELEGRAM_REMINDER_STORAGE_PREFIX}${userId}`,
                String(Date.now() + TELEGRAM_REMINDER_SNOOZE_MS),
            );
        } catch {
            // Storage can be unavailable (private mode); hiding for this page view is still right.
        }
        setDismissed(true);
    };

    return (
        <section className="border-b border-[var(--border-subtle)] bg-[var(--surface-page)]" aria-labelledby="telegram-reminder-title">
            <div className="mx-auto flex w-full max-w-7xl items-center gap-3 px-4 py-2 sm:px-6 lg:px-8">
                <svg className="h-5 w-5 shrink-0 text-[#229ED9]" aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 0C5.371 0 0 5.371 0 12s5.371 12 12 12 12-5.371 12-12S18.629 0 12 0zm5.496 8.246l-1.89 8.91c-.143.637-.523.793-1.059.494l-2.93-2.162-1.414 1.362c-.156.156-.287.287-.586.287l.21-3.004 5.472-4.946c.238-.21-.051-.328-.369-.118l-6.768 4.263-2.91-.909c-.633-.197-.647-.633.133-.936l11.37-4.386c.523-.189.983.118.812.935z" />
                </svg>
                <h2 id="telegram-reminder-title" className="min-w-0 flex-1 text-sm text-[var(--text-primary)] max-sm:line-clamp-3 sm:truncate" title={t(master ? 'notifications.telegram.master.message' : 'notifications.telegram.message')}>
                    {t(master ? 'notifications.telegram.master.title' : 'notifications.telegram.title')}
                </h2>
                <button
                    type="button"
                    onClick={() => router.push('/cabinet/profile#telegram-connection')}
                    aria-label={t('notifications.telegram.connectFull', 'Подключить Telegram')}
                    className="kz-select inline-flex min-h-11 shrink-0 items-center rounded-[var(--radius-control)] px-3 text-sm font-semibold text-[var(--accent-text)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                >
                    {t('notifications.telegram.connectShort', 'Подключить')}
                </button>
                <button
                    type="button"
                    onClick={handleRemindLater}
                    className="kz-select inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    aria-label={t('notifications.telegram.later', 'Напомнить позже')}
                >
                    <svg className="h-5 w-5" aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                </button>
            </div>
        </section>
    );
}


