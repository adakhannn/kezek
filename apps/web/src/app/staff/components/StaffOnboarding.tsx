'use client';

import { useState, useSyncExternalStore } from 'react';

import { useStaffFinanceOn } from '../staffSelectionContext';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';

const STORAGE_KEY = 'staff_onboarding_dismissed_v1';
const DISMISSED = 'kezek-staff-onboarding-dismissed';

function createOnboardingStore() {
    let dismissedInThisTab = false;
    const getSnapshot = () => {
        if (dismissedInThisTab) return false;
        try { return !window.localStorage.getItem(STORAGE_KEY); } catch { return false; }
    };
    const subscribe = (notify: () => void) => {
        const onStorage = (event: StorageEvent) => {
            if (event.key !== null && event.key !== STORAGE_KEY) return;
            dismissedInThisTab = false;
            notify();
        };
        const onDismiss = () => { dismissedInThisTab = true; notify(); };
        window.addEventListener('storage', onStorage);
        window.addEventListener(DISMISSED, onDismiss);
        return () => {
            window.removeEventListener('storage', onStorage);
            window.removeEventListener(DISMISSED, onDismiss);
        };
    };
    const dismiss = () => {
        dismissedInThisTab = true;
        try { window.localStorage.setItem(STORAGE_KEY, '1'); } catch { /* Dismiss for this mounted session. */ }
        window.dispatchEvent(new Event(DISMISSED));
    };
    return { getSnapshot, subscribe, dismiss };
}

export function StaffOnboarding() {
    const { t } = useLanguage();
    const [store] = useState(createOnboardingStore);
    const financeOn = useStaffFinanceOn();
    const visible = useSyncExternalStore(store.subscribe, store.getSnapshot, () => false);

    if (!visible) return null;

    const tips = [
        {
            href: '/staff/bookings',
            icon: (
                <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
            ),
            titleKey: 'staff.onboarding.bookings.title',
            hintKey: 'staff.onboarding.bookings.hint',
        },
        {
            href: '/staff/schedule',
            icon: (
                <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
            ),
            titleKey: 'staff.onboarding.schedule.title',
            hintKey: 'staff.onboarding.schedule.hint',
        },
        {
            href: '/staff/finance',
            icon: (
                <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h4v11H3zM10 3h4v18h-4zM17 8h4v13h-4z" />
                </svg>
            ),
            titleKey: 'staff.onboarding.finance.title',
            hintKey: 'staff.onboarding.finance.hint',
        },
    ] as const;

    return (
        <Card variant="elevated" className="p-4 sm:p-5 border-2 border-[var(--border-default)] bg-[var(--surface-raised)]">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                <div className="flex-1">
                    <h2 className="text-lg font-bold text-[var(--text-primary)] mb-1 flex items-center gap-2">
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-raised)] text-[var(--accent-text)]">
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                        </span>
                        {t('staff.onboarding.title', 'Кратко о разделах')}
                    </h2>
                    <p className="text-sm text-[var(--text-secondary)] mb-4">
                        {t('staff.onboarding.subtitle', 'Здесь вы можете управлять записями, расписанием и учётом смен.')}
                    </p>
                    <ul className="space-y-3">
                        {tips.filter((item) => financeOn || item.href !== '/staff/finance').map((item) => (
                            <li key={item.href}>
                                <Link
                                    href={item.href}
                                    className="flex gap-3 p-2.5 rounded-lg text-left transition-colors hover:bg-[var(--surface-raised)] group"
                                >
                                    <span className="text-[var(--accent-text)] mt-0.5 group-hover:text-[var(--text-secondary)]">
                                        {item.icon}
                                    </span>
                                    <div>
                                        <span className="font-medium text-[var(--text-primary)] block text-sm">
                                            {t(item.titleKey, '')}
                                        </span>
                                        <span className="text-xs text-[var(--text-secondary)]">
                                            {t(item.hintKey, '')}
                                        </span>
                                    </div>
                                </Link>
                            </li>
                        ))}
                    </ul>
                </div>
                <button
                    type="button"
                    onClick={store.dismiss}
                    className="flex-shrink-0 px-4 py-2 text-sm font-medium rounded-lg bg-[var(--ink-fill)] text-[var(--on-ink)] hover:bg-[var(--ink-fill-pressed)] transition-colors"
                >
                    {t('staff.onboarding.dismiss', 'Понятно')}
                </button>
            </div>
        </Card>
    );
}
