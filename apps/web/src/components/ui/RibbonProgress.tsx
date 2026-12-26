'use client';

import { clsx } from 'clsx';

/**
 * The 3 px booking progress line: the brand violet on the filled part, a hairline on the rest
 * (client design §4.4). One of the few places where the interface wears the brand colour.
 */
type RibbonProgressProps = {
    current: number;
    total: number;
    /** Read by screen readers, e.g. «Шаг 2 из 5: Услуга». */
    label: string;
    className?: string;
};

export function RibbonProgress({ current, total, label, className }: RibbonProgressProps) {
    const safeTotal = Math.max(1, total);
    const value = Math.min(safeTotal, Math.max(0, current));
    const percent = (value / safeTotal) * 100;

    return (
        <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={safeTotal}
            aria-valuenow={value}
            aria-valuetext={label}
            aria-label={label}
            className={clsx('relative h-[3px] w-full overflow-hidden rounded-full bg-[var(--border-subtle)]', className)}
            data-testid="ribbon-progress"
        >
            <div
                className="absolute inset-y-0 left-0 rounded-full bg-[var(--brand)] transition-[width] duration-[var(--motion-slow)] ease-[var(--ease-in-out-strong)]"
                style={{ width: `${percent}%` }}
                data-testid="ribbon-progress-fill"
            />
        </div>
    );
}
