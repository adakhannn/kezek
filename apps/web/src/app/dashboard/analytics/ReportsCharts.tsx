'use client';

import { clsx } from 'clsx';

/**
 * The plain visuals of «Отчёты»: bars by day and the weekday x hour heat map. No chart library: bars and cells are
 * boxes scaled to the largest value of the period, every value is in the accessible name / title.
 */
export type DayBar = { date: string; value: number; secondary?: number; label: string };

export function DayBars({ bars, ariaLabel }: { bars: DayBar[]; ariaLabel: string }) {
    const max = Math.max(0, ...bars.map((bar) => bar.value));
    const firstLabel = bars[0]?.label;
    const lastLabel = bars.at(-1)?.label;
    return (
        <figure className="space-y-2" aria-label={ariaLabel} data-testid="day-bars">
            <ul className="flex h-32 items-end gap-px" role="list">
                {bars.map((bar) => {
                    const height = max > 0 ? Math.max((bar.value / max) * 100, bar.value > 0 ? 2 : 0) : 0;
                    const inner = max > 0 && bar.secondary != null ? Math.min((bar.secondary / max) * 100, height) : 0;
                    return (
                        <li key={bar.date} className="relative flex h-full min-w-[2px] flex-1 items-end" title={bar.label} aria-label={bar.label}>
                            <span className="relative block w-full rounded-t-[2px] bg-[var(--border-default)]" style={{ height: `${height}%` }}>
                                {bar.secondary != null ? (
                                    <span className="absolute inset-x-0 bottom-0 block rounded-t-[2px] bg-[var(--accent-primary)]" style={{ height: height > 0 ? `${(inner / height) * 100}%` : 0 }} />
                                ) : null}
                            </span>
                        </li>
                    );
                })}
            </ul>
            <figcaption className="type-caption flex justify-between gap-4 text-[var(--text-muted)]">
                <span>{firstLabel}</span>
                <span className="text-right">{lastLabel}</span>
            </figcaption>
        </figure>
    );
}

export type HeatCell = { weekday: number; hour: number; visits: number };

/**
 * Weekdays as rows (Mon..Sun), hours hourFrom..hourTo as columns. A cell's shade is its share of the busiest cell
 * of the period, so a quiet month still shows its peaks.
 */
export function LoadHeatmap({ cells, hourFrom, hourTo, weekdayLabel, cellLabel, lessLabel, moreLabel }: {
    cells: HeatCell[]; hourFrom: number; hourTo: number;
    weekdayLabel: (weekday: number) => string;
    cellLabel: (cell: HeatCell) => string;
    lessLabel: string; moreLabel: string;
}) {
    const hours = Array.from({ length: Math.max(0, hourTo - hourFrom + 1) }, (_, index) => hourFrom + index);
    const byKey = new Map(cells.map((cell) => [`${cell.weekday}:${cell.hour}`, cell.visits]));
    const max = Math.max(0, ...cells.map((cell) => cell.visits));
    const shade = (visits: number) => (max > 0 ? visits / max : 0);
    return (
        <div className="space-y-3">
            <div className="overflow-x-auto">
                <table className="border-separate border-spacing-[3px] text-xs" data-testid="load-heatmap">
                    <thead>
                        <tr>
                            <th scope="col" className="w-8" />
                            {hours.map((hour) => (
                                <th key={hour} scope="col" className="min-w-7 font-normal text-[var(--text-muted)]">{hour}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {[1, 2, 3, 4, 5, 6, 7].map((weekday) => (
                            <tr key={weekday}>
                                <th scope="row" className="pr-1 text-left font-normal text-[var(--text-secondary)]">{weekdayLabel(weekday)}</th>
                                {hours.map((hour) => {
                                    const visits = byKey.get(`${weekday}:${hour}`) ?? 0;
                                    const cell = { weekday, hour, visits };
                                    return (
                                        <td key={hour} className="p-0">
                                            <span
                                                role="img"
                                                aria-label={cellLabel(cell)}
                                                title={cellLabel(cell)}
                                                data-visits={visits}
                                                className={clsx('block h-7 min-w-7 rounded-[4px]', visits === 0 && 'bg-[var(--surface-raised)]')}
                                                style={visits > 0 ? { backgroundColor: 'var(--accent-primary)', opacity: 0.15 + 0.85 * shade(visits) } : undefined}
                                            />
                                        </td>
                                    );
                                })}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <div className="type-caption flex items-center gap-2 text-[var(--text-muted)]" aria-hidden="true">
                <span>{lessLabel}</span>
                {[0.15, 0.4, 0.65, 1].map((opacity) => (
                    <span key={opacity} className="block h-3 w-5 rounded-[3px] bg-[var(--accent-primary)]" style={{ opacity }} />
                ))}
                <span>{moreLabel}</span>
            </div>
        </div>
    );
}
