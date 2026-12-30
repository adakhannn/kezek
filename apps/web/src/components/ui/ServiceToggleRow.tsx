'use client';

import { clsx } from 'clsx';
import type { ReactNode } from 'react';

/**
 * A service on the salon page (client design §3.5): name, duration, price and a 40 px «+» that
 * becomes an ink «✓». The whole row is one checkbox; a selected row gets a 1.5 px ink ring. A row
 * that cannot be combined with the current choice is dimmed, loses its toggle and says why.
 */
type ServiceToggleRowProps = {
    name: string;
    /** Formatted duration, e.g. «1 ч 30 мин». */
    duration?: string | null;
    /** Formatted price, e.g. «600–900 сом»; an element while it is still being asked for, and then the row is not read out with one. */
    price?: ReactNode;
    selected: boolean;
    onToggle: () => void;
    /** Not combinable with the current choice. */
    disabled?: boolean;
    /** Shown instead of the toggle when disabled: «Нельзя совместить с выбранным». */
    disabledCaption?: string;
    className?: string;
};

export function ServiceToggleRow({
    name,
    duration,
    price,
    selected,
    onToggle,
    disabled = false,
    disabledCaption,
    className,
}: ServiceToggleRowProps) {
    const base = [name, duration, typeof price === 'string' ? price : null].filter(Boolean).join(', ');
    const label = disabled && disabledCaption ? `${base}. ${disabledCaption}` : base;
    const on = selected && !disabled;
    return (
        <button
            type="button"
            role="checkbox"
            aria-checked={on}
            aria-label={label}
            disabled={disabled}
            onClick={onToggle}
            data-testid="service-toggle-row"
            data-selected={on ? 'true' : 'false'}
            className={clsx(
                'kz-press kz-select grid w-full grid-cols-[minmax(0,1fr)_auto_44px] items-center gap-2.5 rounded-[var(--radius-card)] bg-[var(--surface-card)] px-3 py-2.5 text-left',
                on ? 'shadow-[inset_0_0_0_1.5px_var(--ink-fill)]' : 'hover:bg-[color:color-mix(in_srgb,var(--surface-raised)_55%,var(--surface-card))]',
                // The global disabled style would also dim the caption below the threshold; 50 % on the row is the spec.
                'disabled:cursor-not-allowed disabled:opacity-50',
                className,
            )}
        >
            <span className="min-w-0">
                <span className="kz-type-body-medium line-clamp-2 block text-[var(--text-primary)]">{name}</span>
                {disabled && disabledCaption ? (
                    <span className="kz-type-caption mt-0.5 block text-[var(--text-secondary)]">{disabledCaption}</span>
                ) : duration ? (
                    <span className="kz-type-caption kz-tabular mt-0.5 block text-[var(--text-muted)]">{duration}</span>
                ) : null}
            </span>
            <span className="kz-type-body-strong kz-tabular whitespace-nowrap text-right text-[var(--text-primary)]">{price}</span>
            <span className="flex h-11 w-11 items-center justify-center" aria-hidden="true">
                {disabled ? null : (
                    <span
                        className={clsx(
                            'kz-select relative inline-flex h-10 w-10 items-center justify-center rounded-[10px]',
                            on
                                ? 'bg-[var(--ink-fill)] text-[var(--on-ink)]'
                                : 'shadow-[inset_0_0_0_1px_var(--border-default)] text-[var(--text-primary)]',
                        )}
                    >
                        {on ? (
                            <svg key="check" className="kz-check-pop h-5 w-5" viewBox="0 0 20 20" fill="none" data-testid="service-toggle-check">
                                <path d="m4.75 10.25 3.5 3.5 7-7.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                        ) : (
                            <svg key="plus" className="kz-fade-in h-5 w-5" viewBox="0 0 20 20" fill="none" data-testid="service-toggle-plus">
                                <path d="M10 4.5v11M4.5 10h11" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                            </svg>
                        )}
                    </span>
                )}
            </span>
        </button>
    );
}
