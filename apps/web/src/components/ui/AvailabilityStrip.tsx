'use client';

import { clsx } from 'clsx';
import type { CSSProperties } from 'react';

/**
 * The day-rhythm strip (client design §3.3): one cell per 30 minutes of a branch's working window.
 * Free cells are tall violet bars, busy and past cells a thin baseline — the height difference is the
 * non-colour cue. Today an orange tick marks «now». The data comes from props (package S); this component never computes free time itself.
 */
export type AvailabilityWindow = { start: string; end: string };

type AvailabilityStripProps = {
    /** One character per cell: '1' = at least one start in the cell, anything else = busy. */
    mask: string;
    /** Whole hours, e.g. { start: '09:00', end: '21:00' }. */
    window: AvailabilityWindow;
    /** 'small' on rows (10 px), 'big' on the salon panel (28 px). */
    size?: 'small' | 'big';
    /** 0..1 position of «now» inside the window (today only); null hides the tick. */
    nowPosition?: number | null;
    /** The text alternative, e.g. «Свободно 14:00–16:00, 17:00–19:00» (shared `formatFreeRanges`). */
    label: string;
    /**
     * 'hidden' (rows: the row's link label already carries the text), 'visible' (salon page: the text
     * is printed under the strip) or 'label' (the strip itself is an image with that label).
     */
    labelMode?: 'hidden' | 'visible' | 'label';
    /** Play the fill on this render (first appearance only; reduced motion shows it filled). */
    animate?: boolean;
    className?: string;
};

const MAX_FILL_MS = 600;
const CELL_MS = 320;

function hourOf(value: string): number {
    const [hours, minutes] = value.split(':').map(Number);
    return (Number.isFinite(hours) ? hours : 0) + (Number.isFinite(minutes) ? minutes / 60 : 0);
}

/** Axis ticks: the window start, every full third hour after it, and the window end. */
export function availabilityAxis(window: AvailabilityWindow): Array<{ hour: number; position: number }> {
    const start = hourOf(window.start);
    const end = hourOf(window.end);
    const length = end - start;
    if (!(length > 0)) return [];
    const hours: number[] = [];
    for (let hour = Math.ceil(start); hour < end; hour += 3) hours.push(hour);
    // The end label would collide with a tick right before it: less than an hour, or an hour or two of a long day.
    const gap = end - hours[hours.length - 1];
    if (hours.length > 1 && (gap < 1 || gap / length < 0.09)) hours.pop();
    hours.push(end);
    return hours.map((hour) => ({ hour, position: (hour - start) / length }));
}

/** Per-cell stagger so the whole fill (cells + last cell's duration) stays within 600 ms. */
export function stripStaggerMs(cells: number): number {
    if (cells <= 1) return 0;
    return Math.min(10, (MAX_FILL_MS - CELL_MS) / (cells - 1));
}

export function AvailabilityStrip({
    mask,
    window,
    size = 'small',
    nowPosition = null,
    label,
    labelMode = 'hidden',
    animate = false,
    className,
}: AvailabilityStripProps) {
    const cells = Array.from(mask);
    const big = size === 'big';
    const stagger = stripStaggerMs(cells.length);
    const tickDelay = animate ? Math.round((cells.length - 1) * stagger + CELL_MS) : 0;
    const showTick = typeof nowPosition === 'number' && nowPosition >= 0 && nowPosition <= 1;
    const axis = availabilityAxis(window);

    const strip = (
        <div
            className={clsx('@container w-full', labelMode !== 'label' && className)}
            aria-hidden={labelMode === 'label' ? undefined : true}
            role={labelMode === 'label' ? 'img' : undefined}
            aria-label={labelMode === 'label' ? label : undefined}
            data-testid="availability-strip"
            data-size={size}
        >
            <div className={clsx('relative flex items-center', big ? 'h-7 gap-[3px]' : 'h-2.5 gap-0.5')}>
                {cells.map((cell, index) => {
                    const free = cell === '1';
                    return (
                        <span
                            key={index}
                            data-free={free ? 'true' : 'false'}
                            className={clsx(
                                'kz-strip-cell block flex-1 transition-colors duration-[var(--motion-select)]',
                                animate && 'kz-strip-cell-in',
                                free
                                    ? clsx('h-full bg-[var(--free)]', big ? 'rounded-[4px]' : 'rounded-[2px]')
                                    : clsx('bg-[var(--busy)]', big ? 'h-1.5 rounded-[3px]' : 'h-1 rounded-[2px]'),
                            )}
                            style={animate ? ({ animationDelay: `${Math.round(index * stagger)}ms` } as CSSProperties) : undefined}
                        />
                    );
                })}
                {showTick ? (
                    <span
                        className={clsx(
                            'pointer-events-none absolute -bottom-[3px] -top-[3px] w-0.5 -translate-x-1/2 rounded-[1px] bg-[var(--now)]',
                            animate && 'kz-strip-tick-in',
                        )}
                        style={{ left: `${(nowPosition as number) * 100}%`, animationDelay: animate ? `${tickDelay}ms` : undefined }}
                        data-testid="availability-now"
                    />
                ) : null}
            </div>
            {axis.length > 0 ? (
                <div className="relative mt-1 hidden h-3.5 @min-[280px]:block" data-testid="availability-axis">
                    {axis.map(({ hour, position }, index) => (
                        <span
                            key={hour}
                            className={clsx(
                                'kz-type-micro kz-tabular absolute top-0 text-[var(--text-muted)]',
                                index === 0 ? '' : index === axis.length - 1 ? '-translate-x-full' : '-translate-x-1/2',
                            )}
                            style={{ left: `${position * 100}%` }}
                        >
                            {Number.isInteger(hour)
                                ? hour
                                : `${Math.floor(hour)}:${String(Math.round((hour % 1) * 60)).padStart(2, '0')}`}
                        </span>
                    ))}
                </div>
            ) : null}
        </div>
    );

    if (labelMode !== 'visible') return strip;

    return (
        <div className={className}>
            {strip}
            <p className="kz-type-caption mt-2 text-[var(--text-secondary)]" data-testid="availability-text">
                {label}
            </p>
        </div>
    );
}
