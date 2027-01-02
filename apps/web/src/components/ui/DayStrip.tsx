'use client';

import { clsx } from 'clsx';
import { useEffect, useRef } from 'react';

/**
 * The day ribbon (client design §3.6): 56 × 72 chips, weekday over a large tabular day number and,
 * when counts are known, a 26 × 4 bar of free times (violet on the busy track, full at 12). The
 * chosen day fills with ink. A day off or a fully booked day is transparent with a hairline ring,
 * its number struck through, no bar, not selectable — the meaning is in its label. Counts are an
 * enhancement: while they load the bars are skeletons; without them the days still work.
 */
export type DayStripDay = {
    key: string;
    weekday: string;
    day: string;
    /** Legacy: a month under the number (direction C puts the month in a caption above instead). */
    month?: string;
    disabled?: boolean;
    /** Free start times that day; undefined = unknown (no bar). */
    count?: number;
    /** Full label for screen readers, e.g. «Ср, 9 декабря, 12 свободных окон». */
    ariaLabel: string;
};

type DayStripProps = {
    days: ReadonlyArray<DayStripDay>;
    selectedKey: string | null;
    onSelect: (key: string) => void;
    ariaLabel: string;
    /** Counts are loading: show skeleton bars. */
    countsLoading?: boolean;
    /** The last chip that brings more days; absent when there are no more. */
    onMore?: () => void;
    moreLabel?: string;
    moreAriaLabel?: string;
    className?: string;
};

/** A day's bar fill: count / 12, capped at the full width. */
export const DAY_COUNT_FULL = 12;

export function dayCountFill(count: number | undefined): number {
    if (!count || count <= 0) return 0;
    return Math.min(count / DAY_COUNT_FULL, 1);
}

export function DayStrip({ days, selectedKey, onSelect, ariaLabel, countsLoading = false, onMore, moreLabel, moreAriaLabel, className }: DayStripProps) {
    const selectedRef = useRef<HTMLButtonElement | null>(null);

    useEffect(() => {
        const element = selectedRef.current;
        if (element && typeof element.scrollIntoView === 'function') {
            element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
    }, [selectedKey]);

    return (
        <div
            role="radiogroup"
            aria-label={ariaLabel}
            className={clsx('-mx-1 flex snap-x gap-1.5 overflow-x-auto px-1 py-1 [scrollbar-width:none]', className)}
            data-testid="day-strip"
        >
            {days.map((item) => {
                const selected = item.key === selectedKey;
                const off = Boolean(item.disabled) && !selected;
                const showBar = !off && (countsLoading || typeof item.count === 'number');
                return (
                    <button
                        key={item.key}
                        ref={selected ? selectedRef : undefined}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={item.ariaLabel}
                        disabled={item.disabled}
                        onClick={() => onSelect(item.key)}
                        data-day={item.key}
                        className={clsx(
                            'kz-press kz-press-sm flex h-[72px] w-14 shrink-0 snap-start flex-col items-center justify-center gap-0.5 rounded-[var(--radius-card)] text-center',
                            // Disabled days stay readable as numbers: no global 50 % opacity on them.
                            'disabled:cursor-not-allowed disabled:opacity-100',
                            selected
                                ? 'bg-[var(--ink-fill)] text-[var(--on-ink)]'
                                : off
                                    ? 'bg-transparent text-[var(--text-muted)] shadow-[inset_0_0_0_1px_var(--border-subtle)]'
                                    : 'bg-[var(--surface-card)] text-[var(--text-primary)] hover:shadow-[inset_0_0_0_1px_var(--border-default)]',
                        )}
                    >
                        <span
                            className={clsx(
                                'kz-type-label',
                                selected ? 'opacity-70' : off ? 'text-current' : 'text-[var(--text-secondary)]',
                            )}
                        >
                            {item.weekday}
                        </span>
                        <span
                            className={clsx(
                                'kz-tabular text-[19px] font-semibold leading-6',
                                off && 'line-through decoration-1',
                            )}
                        >
                            {item.day}
                        </span>
                        {item.month ? <span className="text-[11px] leading-3 opacity-80">{item.month}</span> : null}
                        {showBar ? (
                            <span
                                className={clsx(
                                    'mt-1 block h-1 w-[26px] overflow-hidden rounded-[2px]',
                                    countsLoading && typeof item.count !== 'number'
                                        ? 'kz-skeleton bg-[var(--surface-raised)]'
                                        : selected
                                            ? 'bg-[color:color-mix(in_srgb,var(--on-ink)_30%,transparent)]'
                                            : 'bg-[var(--busy)]',
                                )}
                                aria-hidden="true"
                                data-testid="day-count-bar"
                            >
                                {typeof item.count === 'number' ? (
                                    <span
                                        className={clsx('kz-bar-grow block h-full rounded-[2px]', selected ? 'bg-[var(--on-ink)]' : 'bg-[var(--free)]')}
                                        style={{ width: `${dayCountFill(item.count) * 100}%` }}
                                    />
                                ) : null}
                            </span>
                        ) : null}
                    </button>
                );
            })}
            {onMore ? (
                <button
                    type="button"
                    onClick={onMore}
                    aria-label={moreAriaLabel}
                    className="kz-press kz-press-sm kz-type-label flex h-[72px] min-w-14 shrink-0 snap-start items-center justify-center rounded-[var(--radius-card)] px-2 text-[var(--accent-text)] shadow-[inset_0_0_0_1px_var(--border-default)]"
                    data-testid="day-strip-more"
                >
                    {moreLabel}
                </button>
            ) : null}
        </div>
    );
}
