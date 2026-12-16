'use client';

import { clsx } from 'clsx';
import { type KeyboardEvent, useRef } from 'react';

/**
 * A segmented single choice (client design §3.2): «Сегодня / Завтра / Другой день», the audience
 * toggle, «Предстоящие | Прошедшие». A 44 px track on the surface with a hairline ring, radius 12,
 * padding 3; the chosen segment lifts to the canvas with a hairline-strong ring and ink text, the
 * others are ink2. Only colour changes (160 ms); the segment does not slide.
 */
export type SegmentedOption<T extends string> = {
    value: T;
    label: string;
    disabled?: boolean;
    /** A count badge after the label (raised, radius 8), shown only when > 0: «Предстоящие 2». */
    count?: number;
    /** The accessible name when the visible text is not enough (a label with its count). */
    ariaLabel?: string;
};

type SegmentedControlProps<T extends string> = {
    options: ReadonlyArray<SegmentedOption<T>>;
    value: T | null;
    onChange: (value: T) => void;
    ariaLabel: string;
    disabled?: boolean;
    fullWidth?: boolean;
    /** Segments that do not fit one row go to the next one: the track grows with them. */
    wrap?: boolean;
    className?: string;
};

export function SegmentedControl<T extends string>({
    options,
    value,
    onChange,
    ariaLabel,
    disabled = false,
    fullWidth = false,
    wrap = false,
    className,
}: SegmentedControlProps<T>) {
    const refs = useRef(new Map<string, HTMLButtonElement>());
    const enabled = options.filter((option) => !option.disabled);
    const tabStop = enabled.some((option) => option.value === value) ? value : enabled[0]?.value;

    function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, current: T) {
        if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(event.key) || enabled.length === 0) return;
        event.preventDefault();
        const index = enabled.findIndex((option) => option.value === current);
        const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
        const next = enabled[(index + step + enabled.length) % enabled.length];
        refs.current.get(next.value)?.focus();
        if (!disabled) onChange(next.value);
    }

    return (
        <div
            role="radiogroup"
            aria-label={ariaLabel}
            className={clsx(
                'inline-flex items-center gap-x-0.5 rounded-[var(--radius-control)] bg-[var(--surface-card)] p-[3px] shadow-[inset_0_0_0_1px_var(--border-subtle)]',
                // 6 px between rows keeps the 44 px targets of two rows from overlapping.
                wrap ? 'min-h-11 flex-wrap gap-y-1.5' : 'h-11',
                fullWidth ? 'flex w-full' : 'max-w-full',
                className,
            )}
        >
            {options.map((option) => {
                const selected = option.value === value;
                return (
                    <button
                        key={option.value}
                        ref={(element) => {
                            if (element) refs.current.set(option.value, element);
                            else refs.current.delete(option.value);
                        }}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={option.ariaLabel}
                        tabIndex={option.value === tabStop ? 0 : -1}
                        disabled={disabled || option.disabled}
                        onClick={() => {
                            if (!selected) onChange(option.value);
                        }}
                        onKeyDown={(event) => onKeyDown(event, option.value)}
                        className={clsx(
                            // 38 px segment inside the 44 px track: the track's padding is part of the target.
                            'kz-select kz-type-callout relative inline-flex h-[38px] min-w-0 items-center justify-center whitespace-nowrap rounded-[9px] px-4',
                            "before:absolute before:inset-x-0 before:-inset-y-[3px] before:content-['']",
                            fullWidth && (wrap ? 'flex-auto' : 'flex-1'),
                            selected
                                ? 'bg-[var(--surface-canvas)] text-[var(--text-primary)] shadow-[0_0_0_1px_var(--border-default)]'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                        )}
                    >
                        {option.label}
                        {option.count && option.count > 0 ? (
                            <span aria-hidden="true" className="kz-type-label kz-tabular ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-[var(--radius-chip)] bg-[var(--surface-raised)] px-1.5 text-[var(--text-secondary)]">
                                {option.count}
                            </span>
                        ) : null}
                    </button>
                );
            })}
        </div>
    );
}
