'use client';

import { useEffect, useState } from 'react';

import { launchStepTitle } from './home/dashboardHomeViewModel';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';
import type { LaunchChecklist } from '@/lib/launchChecklist';

/** The query flag a create form adds to the list it returns to. */
export const LAUNCH_SAVED_PARAM = 'saved';

/**
 * «Готово. Следующий шаг: …» after a branch, service or staff member is saved while the launch
 * checklist is unfinished: it reads the same checklist as the dashboard home and links to the next
 * step. Shown once: the flag is removed from the address. The app shows the same after a save
 * (announceNextLaunchStep).
 */
export function LaunchNextStepNotice({ show }: { show?: boolean }) {
    const { t } = useLanguage();
    const [checklist, setChecklist] = useState<LaunchChecklist | null>(null);

    useEffect(() => {
        let active = true;
        const url = new URL(window.location.href);
        const flagged = show ?? url.searchParams.get(LAUNCH_SAVED_PARAM) === '1';
        if (!flagged) return;
        if (url.searchParams.has(LAUNCH_SAVED_PARAM)) {
            url.searchParams.delete(LAUNCH_SAVED_PARAM);
            window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
        }
        fetch('/api/dashboard/overview')
            .then((response) => response.json())
            .then((json: { ok?: boolean; data?: { launchChecklist?: LaunchChecklist } }) => {
                if (active && json?.ok && json.data?.launchChecklist) setChecklist(json.data.launchChecklist);
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, [show]);

    const next = checklist?.steps.find((step) => step.key === checklist.next) ?? null;
    if (!checklist || !next) return null;

    return (
        <div
            role="status"
            data-testid="launch-next-step"
            className="flex flex-col gap-3 rounded-2xl border border-[var(--status-success-border)] bg-[var(--status-success-soft)] px-4 py-3 text-[var(--status-success-text)] shadow-sm sm:flex-row sm:items-center sm:justify-between"
        >
            <p className="type-body">
                {t('dashboard.launch.next.title', 'Готово. Следующий шаг: {step}').replace('{step}', launchStepTitle(next.key, t))}
            </p>
            <Link
                href={next.href}
                className="inline-flex shrink-0 items-center justify-center rounded-lg bg-[var(--status-success)] px-3 py-2 text-sm font-medium text-[var(--text-inverse)] hover:bg-[var(--status-success)]"
            >
                {t('dashboard.launch.next.go', 'Перейти')}
            </Link>
        </div>
    );
}
