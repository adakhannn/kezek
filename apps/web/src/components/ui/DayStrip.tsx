'use client';

import { clsx } from 'clsx';
import { useEffect, useRef } from 'react';

/**
 * A horizontal strip of day chips (client design §4.4, step «Время»). A chip shows the weekday and the
 * day number, the month only where the caller passes one. A day without free time is disabled: a
 * tertiary number with a line through it and no word inside, the full meaning in the label.
 */
export type DayStripDay = {
    key: string;
    weekday: string;
    day: string;
    month?: string;
    disabled?: boolean;
    /** Full label for screen readers, e.g. «Вт, 8 декабря, нет свободного времени». */
    ariaLabel: string;
};

type DayStripProps = {
    days: ReadonlyArray<DayStripDay>;
    selectedKey: string | null;
    onSelect: (key: string) => void;
    ariaLabel: string;
    className?: string;
};

export function DayStrip({ days, selectedKey, onSelect, ariaLabel, className }: DayStripProps) {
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
            className={clsx('-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]', className)}
            data-testid="day-strip"
        >
            {days.map((item) => {
                const selected = item.key === selectedKey;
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
                            'kz-press flex h-16 w-14 shrink-0 snap-start flex-col items-center justify-center rounded-[var(--radius-control)] border text-center',
                            // Disabled days stay readable as numbers: no global 50 % opacity on them.
                            'disabled:cursor-not-allowed disabled:opacity-100',
                            selected
                                ? 'border-transparent bg-[var(--accent-fill)] text-[var(--accent-on-fill)]'
                                : item.disabled
                                    ? 'border-transparent bg-transparent text-[var(--text-muted)]'
                                    : 'border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-primary)] hover:border-[var(--selected-border)]',
                        )}
                    >
                        <span className={clsx('text-xs font-medium leading-4', selected ? 'opacity-90' : 'text-current')}>
                            {item.weekday}
                        </span>
                        <span
                            className={clsx(
                                'kz-tabular text-lg font-semibold leading-6',
                                item.disabled && 'line-through decoration-1',
                            )}
                        >
                            {item.day}
                        </span>
                        {item.month ? <span className="text-[11px] leading-3 opacity-80">{item.month}</span> : null}
                    </button>
                );
            })}
        </div>
    );
}
