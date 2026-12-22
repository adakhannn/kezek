'use client';


import type { DashboardLaunchItem } from './types';

import Link from '@/components/ui/IntentLink';

type DashboardLaunchChecklistProps = {
    items: DashboardLaunchItem[];
    ready: boolean;
    title: string;
    progressLabel: string;
    introLabel: string;
    readyLabel: string;
    readyText: string;
    recommendedLabel: string;
    /** «Я сам работаю мастером», shown under the staff step while it is offered. */
    selfStaffAction?: React.ReactNode;
};

/**
 * The launch checklist of the dashboard home: steps 1–5 make online booking possible («Готово»),
 * 6–7 are recommended. Every step links to the screen that fixes it. The app shows the same steps
 * (ManageOverviewScreen).
 */
export function DashboardLaunchChecklist({
    items,
    ready,
    title,
    progressLabel,
    introLabel,
    readyLabel,
    readyText,
    recommendedLabel,
    selfStaffAction,
}: DashboardLaunchChecklistProps) {
    if (items.length === 0 || items.every((item) => item.done)) {
        return null;
    }
    const done = items.filter((item) => item.done).length;

    return (
        <section
            aria-labelledby="launch-checklist-title"
            data-testid="launch-checklist"
            className={`rounded-[26px] border px-4 py-4 shadow-sm ${ready
                ? 'border-[var(--status-success-border)] bg-[var(--status-success-soft)]'
                : 'border-[var(--status-warning-border)] bg-[var(--status-warning-soft)]'}`}
        >
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                <div>
                    <h2 id="launch-checklist-title" className="type-section-title [color:var(--text-primary)]">
                        {title}
                        {ready ? (
                            <span className="type-label ml-2 inline-flex rounded-full bg-[var(--status-success)] px-2 py-0.5 align-middle text-[var(--text-inverse)]">
                                {readyLabel}
                            </span>
                        ) : null}
                    </h2>
                    <p className="type-body mt-1 [color:var(--text-secondary)]">{ready ? readyText : introLabel}</p>
                </div>
                <div className="rounded-full border border-current/10 bg-white/70 px-3 py-2 text-xs font-medium [color:var(--text-primary)] shadow-sm dark:bg-black/20">
                    {progressLabel.replace('{done}', String(done)).replace('{total}', String(items.length))}
                </div>
            </div>

            <ol className="mt-4 grid gap-3 md:grid-cols-2">
                {items.map((item, index) => (
                    <li key={item.key} className="flex flex-col gap-2" data-testid={`launch-step-${item.key}`} data-done={item.done ? 'true' : 'false'}>
                        <Link
                            href={item.href}
                            className={`flex flex-1 gap-3 rounded-2xl border px-3 py-3 shadow-sm transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-md)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${item.done
                                ? 'border-[var(--status-success-border)] bg-white/60 dark:bg-emerald-950/30'
                                : 'border-[var(--status-warning-border)] bg-white/80 dark:bg-amber-950/40'}`}
                        >
                            <span
                                aria-hidden="true"
                                className={`type-label inline-flex h-7 min-w-7 items-center justify-center rounded-full ${item.done
                                    ? 'bg-[var(--status-success)] text-[var(--text-inverse)]'
                                    : 'bg-[var(--status-warning-soft)] text-[var(--status-warning-text)]'}`}
                            >
                                {item.done ? '✓' : index + 1}
                            </span>
                            <span className="min-w-0">
                                <span className="type-label block [color:var(--text-primary)]">
                                    {item.title}
                                    {!item.required ? (
                                        <span className="ml-2 rounded-full border max-md:inline-block border-current/15 px-2 py-0.5 text-[11px] font-normal [color:var(--text-muted)]">
                                            {recommendedLabel}
                                        </span>
                                    ) : null}
                                </span>
                                <span className={`type-caption mt-1 block ${item.done ? '[color:var(--text-muted)]' : '[color:var(--text-secondary)]'}`}>
                                    {item.hint}
                                </span>
                            </span>
                        </Link>
                        {item.key === 'staff' && selfStaffAction ? <div className="px-1">{selfStaffAction}</div> : null}
                    </li>
                ))}
            </ol>
        </section>
    );
}
