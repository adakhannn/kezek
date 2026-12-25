'use client';


import type { DashboardHomeFocus, DashboardQuickAction } from './types';

import Link from '@/components/ui/IntentLink';

type DashboardQuickActionsCardProps = {
    actions: DashboardQuickAction[];
    /** What the day asks for first; null while the launch checklist says it instead. */
    focus: DashboardHomeFocus | null;
    title: string;
};

const focusToneClasses: Record<DashboardHomeFocus['tone'], string> = {
    warning:
        'border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] text-[var(--text-primary)]',
    info: 'border-[var(--border-default)] bg-[var(--surface-raised)] text-[var(--accent-text)]',
    success:
        'border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--text-primary)]',
};

export function DashboardQuickActionsCard({ actions, focus, title }: DashboardQuickActionsCardProps) {
    if (!focus && actions.length === 0) return null;
    return (
        <section className="rounded-2xl border border-[var(--border-default)] bg-[var(--surface-card)] p-4 shadow-[var(--shadow-md)] sm:p-5">
            <div className={`grid items-start gap-5 ${focus && actions.length > 0 ? 'xl:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.6fr)]' : ''}`}>
                {focus ? (
                    <div className={`self-start rounded-2xl border p-5 shadow-sm ${focusToneClasses[focus.tone]}`}>
                        <h2 className="type-section-title">{focus.title}</h2>
                        <p className="type-body mt-2 max-w-[32rem] opacity-85">{focus.description}</p>
                        <Link
                            href={focus.href}
                            className="type-label mt-5 inline-flex min-h-11 items-center gap-2 rounded-lg border border-current/15 bg-black/5 px-4 py-2.5 text-current transition hover:bg-black/10 dark:bg-white/5 dark:hover:bg-white/10"
                        >
                            {focus.ctaLabel}
                            <span aria-hidden="true">→</span>
                        </Link>
                    </div>
                ) : null}

                {actions.length > 0 ? (
                    <div className="min-w-0">
                        <h2 className="type-section-title [color:var(--text-primary)]">{title}</h2>
                        <div className="mt-4 grid gap-3 sm:grid-cols-2">
                            {actions.map((action) => (
                                <Link
                                    key={action.key}
                                    href={action.href}
                                    className={`group flex items-center justify-between gap-3 rounded-2xl border px-4 py-4 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-[var(--shadow-md)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${action.className}`}
                                >
                                    <span className="min-w-0">
                                        <span className="type-section-title block">{action.title}</span>
                                        <span className={`type-caption mt-1 block ${action.hintClassName}`}>{action.hint}</span>
                                    </span>
                                    <span aria-hidden="true" className="shrink-0 opacity-90 transition group-hover:translate-x-0.5">→</span>
                                </Link>
                            ))}
                        </div>
                    </div>
                ) : null}
            </div>
        </section>
    );
}
