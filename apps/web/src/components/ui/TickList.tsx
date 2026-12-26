'use client';

import { clsx } from 'clsx';
import { useId } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

export type TickItem = { id: string; title: string; note?: string | null };

/** More rows than this are folded under their count: a form stays short in a salon with forty services. */
const OPEN_ROWS = 6;

type TickListProps = {
    label: string;
    hint?: string;
    items: TickItem[];
    ticked: ReadonlySet<string>;
    /** The rows pressed and their new state. */
    change: (ids: string[], on: boolean) => void;
    /** One press for every row, offered from four rows on. */
    all?: boolean;
    disabled?: boolean;
    error?: string;
    testId?: string;
};

/** Some of a list, by ticks in rows big enough for a thumb. */
export function TickList({ label, hint, items, ticked, change, all = true, disabled = false, error, testId }: TickListProps) {
    const { t } = useLanguage();
    const labelId = useId();
    const count = items.filter(({ id }) => ticked.has(id)).length;
    const full = count === items.length;
    const toggleAll = all && items.length > 3 ? (
        <button
            type="button"
            disabled={disabled}
            onClick={() => change(items.map(({ id }) => id), !full)}
            className="min-h-11 shrink-0 text-sm font-medium text-[var(--accent-text)] hover:underline disabled:opacity-50"
        >
            {t(full ? 'dashboard.tick.none' : 'dashboard.tick.all')}
        </button>
    ) : null;
    const rows = items.map(({ id, title, note }, index) => (
        <li key={id}>
            <label className={clsx('flex min-h-12 items-center gap-3 px-4 py-2', disabled ? 'opacity-60' : 'cursor-pointer hover:bg-[var(--surface-raised)]')}>
                <input
                    type="checkbox"
                    checked={ticked.has(id)}
                    disabled={disabled}
                    data-problem={error && index === 0 ? 'true' : undefined}
                    onChange={(event) => change([id], event.target.checked)}
                    className="h-5 w-5 shrink-0 rounded border-[var(--border-default)]"
                />
                <span className="min-w-0 break-words text-sm text-[var(--text-primary)]">
                    {title}
                    {note ? <span className="type-caption block text-[var(--text-muted)]">{note}</span> : null}
                </span>
            </label>
        </li>
    ));
    const card = 'rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]';
    const list = 'divide-y divide-[var(--border-subtle)]';

    return (
        <div role="group" aria-labelledby={labelId} className="space-y-2" data-testid={testId}>
            {items.length > OPEN_ROWS ? (
                <details className={clsx('group', card)}>
                    <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
                        <span>
                            <span id={labelId} className="block font-semibold text-[var(--text-primary)]">{label}</span>
                            <span className="type-caption block text-[var(--text-secondary)]">
                                {t('dashboard.tick.count').replace('{count}', String(count)).replace('{total}', String(items.length))}
                            </span>
                        </span>
                        <span aria-hidden="true" className="text-[var(--text-muted)] transition-transform group-open:rotate-90">›</span>
                    </summary>
                    <div className="border-t border-[var(--border-subtle)]">
                        <div className="flex items-center justify-between gap-3 px-4 py-1">
                            <p className="type-caption text-[var(--text-secondary)]">{hint}</p>
                            {toggleAll}
                        </div>
                        <ul className={clsx('border-t border-[var(--border-subtle)]', list)}>{rows}</ul>
                    </div>
                </details>
            ) : (
                <>
                    <div className="flex items-end justify-between gap-3">
                        <div>
                            <p id={labelId} className="type-caption font-medium text-[var(--text-secondary)]">{label}</p>
                            {hint ? <p className="type-caption text-[var(--text-muted)]">{hint}</p> : null}
                        </div>
                        {toggleAll}
                    </div>
                    <ul className={clsx('overflow-hidden', card, list)}>{rows}</ul>
                </>
            )}
            {error ? <p role="alert" className="type-caption text-[var(--status-danger)]">{error}</p> : null}
        </div>
    );
}
