/*
 * The pure model of an availability strip (docs/design/CLIENT_DESIGN_DIRECTION.md §3.3). The
 * data — which 30-minute cells have a free start — comes from package S (or, in the time step, from
 * the live slots through the same helper). Until S lands the strip takes the mask from props, and
 * these helpers stay local; when the shared S helpers exist they replace `freeRanges` and
 * `formatFreeRanges` here, with the same output.
 */

import { motion } from '../../constants/motion';
import type { Translate } from '../../i18n/translate';

/** Minutes in one strip cell. */
export const STRIP_CELL_MIN = 30;
export const STRIP_MIN_CELLS = 8;
export const STRIP_MAX_CELLS = 32;
/** The default window when a branch's hours are unknown: 09:00–21:00. */
export const STRIP_DEFAULT_WINDOW = { start: 9 * 60, end: 21 * 60 } as const;
/** Rows narrower than this hide the axis. */
export const STRIP_AXIS_MIN_WIDTH = 280;
/** More free ranges than this collapse into «и ещё N». */
export const STRIP_MAX_RANGES = 3;

export type FreeRange = { start: number; end: number };

/** HH:MM for minutes since midnight: 840 -> «14:00», 570 -> «09:30». */
export function clock(minutes: number): string {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Consecutive free cells merged into ranges, in minutes since midnight. A range ends at the end of
 * its last free cell (it says when appointments can start).
 */
export function freeRanges(windowStart: number, cells: readonly boolean[]): FreeRange[] {
    const ranges: FreeRange[] = [];
    let open: number | null = null;
    cells.forEach((free, index) => {
        const at = windowStart + index * STRIP_CELL_MIN;
        if (free && open === null) open = at;
        if (!free && open !== null) {
            ranges.push({ start: open, end: at });
            open = null;
        }
    });
    if (open !== null) ranges.push({ start: open, end: windowStart + cells.length * STRIP_CELL_MIN });
    return ranges;
}

/**
 * The strip's text alternative: «Свободно 14:00–16:00, 17:00–19:00»; more than three ranges ->
 * the first three «и ещё 2»; none -> «Свободного времени нет». Ranges use an en dash, no spaces.
 */
export function formatFreeRanges(ranges: readonly FreeRange[], t: Translate): string {
    if (ranges.length === 0) return t('ui.availability.none');
    const shown = ranges.slice(0, STRIP_MAX_RANGES).map((range) => `${clock(range.start)}–${clock(range.end)}`).join(', ');
    const rest = ranges.length - STRIP_MAX_RANGES;
    const text = t('ui.availability.free', { ranges: shown });
    return rest > 0 ? `${text} ${t('ui.availability.more', { count: rest })}` : text;
}

/** Axis labels: the window start, every full third hour after it, and the window end («9 12 15 18 21»). */
export function stripAxisHours(windowStart: number, cellCount: number): number[] {
    const startHour = Math.floor(windowStart / 60);
    const endHour = Math.ceil((windowStart + cellCount * STRIP_CELL_MIN) / 60);
    const hours: number[] = [];
    for (let hour = startHour; hour < endHour; hour += 3) hours.push(hour);
    if (hours[hours.length - 1] !== endHour) {
        // Drop a label that would sit closer than an hour to the end one.
        if (hours.length > 1 && endHour - hours[hours.length - 1] < 2) hours.pop();
        hours.push(endHour);
    }
    return hours;
}

/** Where the now tick sits, 0..1 across the strip, or null when now is outside the window. */
export function nowTickFraction(windowStart: number, cellCount: number, nowMinutes: number | null | undefined): number | null {
    if (nowMinutes == null) return null;
    const length = cellCount * STRIP_CELL_MIN;
    if (length <= 0 || nowMinutes < windowStart || nowMinutes > windowStart + length) return null;
    return (nowMinutes - windowStart) / length;
}

/** Stagger per cell so the whole fill ends within `motion.strip.maxTotal` (10 ms, less for long strips). */
export function stripStagger(cellCount: number): number {
    if (cellCount <= 1) return 0;
    const room = motion.strip.maxTotal - motion.strip.cellDuration;
    return Math.min(motion.strip.stagger, room / (cellCount - 1));
}
