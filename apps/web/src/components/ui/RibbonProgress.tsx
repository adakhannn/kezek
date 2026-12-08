'use client';

import { clsx } from 'clsx';

/**
 * The 3 px booking progress line: the logo gradient on the filled part, a hairline on the rest
 * (client design §4.4). One of the four places the brand ribbon may appear.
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
            {/*
              * The whole ribbon (amber → magenta → violet) fits the filled part. Spread over the full track,
              * an early step showed only its amber end, and amber alone means «now» in direction C (§2.1);
              * here the ribbon is the brand, so all three colours show at every step.
              */}
            <div
                className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-[var(--motion-slow)] ease-[var(--ease-in-out-strong)]"
                style={{ width: `${percent}%`, backgroundImage: 'var(--brand-ribbon)' }}
                data-testid="ribbon-progress-fill"
            />
        </div>
    );
}
