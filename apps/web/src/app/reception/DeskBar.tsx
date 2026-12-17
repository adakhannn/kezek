'use client';

import { formatInTimeZone } from 'date-fns-tz';
import { useEffect, useState } from 'react';

import { LanguageSwitcher } from '@/app/_components/i18n/LanguageSwitcher';

/** The time of the salon, once a minute is enough. */
export function useNow(): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 15_000);
        return () => clearInterval(timer);
    }, []);
    return now;
}

export function DeskBar({ title, note, timeZone, children }: { title: string; note: string; timeZone: string; children?: React.ReactNode }) {
    const now = useNow();
    return (
        <header className="sticky top-0 z-[100] border-b border-[var(--border-subtle)] bg-[var(--surface-page)]">
            <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 sm:px-6">
                <div className="mr-auto min-w-0">
                    <h1 className="break-words text-[17px] font-semibold text-[var(--text-primary)]">{title}</h1>
                    <p className="break-words text-sm text-[var(--text-secondary)]">{note}</p>
                </div>
                <time className="text-xl font-semibold tabular-nums text-[var(--text-primary)]" suppressHydrationWarning>{formatInTimeZone(now, timeZone, 'HH:mm')}</time>
                {children ?? <LanguageSwitcher />}
            </div>
        </header>
    );
}
