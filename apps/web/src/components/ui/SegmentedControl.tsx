'use client';

import { clsx } from 'clsx';
import { type KeyboardEvent, useRef } from 'react';

/**
 * A compact single-choice control (36 px high inside a 44 px hit area): the audience toggle,
 * «Предстоящие | Прошедшие». The selected segment fills with the accent; only colour animates.
 */
export type SegmentedOption<T extends string> = {
    value: T;
    label: string;
    disabled?: boolean;
};

type SegmentedControlProps<T extends string> = {
    options: ReadonlyArray<SegmentedOption<T>>;
    value: T | null;
    onChange: (value: T) => void;
    ariaLabel: string;
    disabled?: boolean;
    fullWidth?: boolean;
    className?: string;
};

export function SegmentedControl<T extends string>({
    options,
    value,
    onChange,
    ariaLabel,
    disabled = false,
    fullWidth = false,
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
                'inline-flex items-center gap-1 rounded-full bg-[var(--surface-raised)] p-1',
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
                        tabIndex={option.value === tabStop ? 0 : -1}
                        disabled={disabled || option.disabled}
                        onClick={() => {
                            if (!selected) onChange(option.value);
                        }}
                        onKeyDown={(event) => onKeyDown(event, option.value)}
                        className={clsx(
                            // 36 px visual height; the transparent outline band keeps a 44 px target.
                            'kz-select relative inline-flex min-h-9 items-center justify-center whitespace-nowrap rounded-full px-4 text-sm font-medium',
                            "before:absolute before:inset-x-0 before:-inset-y-1 before:content-['']",
                            fullWidth && 'flex-1',
                            selected
                                ? 'bg-[var(--accent-fill)] text-[var(--accent-on-fill)]'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                        )}
                    >
                        {option.label}
                    </button>
                );
            })}
        </div>
    );
}
