/**
 * Free-time helpers of client direction C «Ритм» (docs/design/CLIENT_REDESIGN_PLAN.md, package S2).
 *
 * The availability API (GET /api/public/availability, /days) and both clients build the strip, its text
 * alternative and the «now» tick with these functions, so the strip on home, on the salon page and in
 * the time step reads the same start times the same way. Pure: no React, no Supabase.
 */

/** One strip cell is 30 minutes. */
export const AVAILABILITY_CELL_MIN = 30;

/** How far ahead the nearest free time and the day ribbon look (today + 13 days); also the longest question about days. */
export const AVAILABILITY_LOOKAHEAD_DAYS = 14;

/**
 * The day ribbon of «Время» opens with the first two weeks and grows by two more with «Ещё», to the last
 * day a booking may be made for: nobody waits for, and the database does not count, days no one looks at.
 * How many such steps show `day`; 1 when it is not among the days.
 */
export function ribbonStepsFor(days: readonly string[], day: string | null | undefined): number {
    const index = day ? days.indexOf(day) : -1;
    return index < 0 ? 1 : Math.floor(index / AVAILABILITY_LOOKAHEAD_DAYS) + 1;
}

/** One question of GET /api/public/availability/days covers at most two weeks: a longer ribbon asks several. */
export function dayCountWindows(from: string, days: number): Array<{ from: string; days: number }> {
    const start = Date.parse(`${from}T00:00:00Z`);
    if (!Number.isFinite(start)) return [];
    const windows: Array<{ from: string; days: number }> = [];
    for (let offset = 0; offset < days; offset += AVAILABILITY_LOOKAHEAD_DAYS) {
        windows.push({
            from: new Date(start + offset * 86_400_000).toISOString().slice(0, 10),
            days: Math.min(AVAILABILITY_LOOKAHEAD_DAYS, days - offset),
        });
    }
    return windows;
}

/** Why the salon's own form of a new booking has no time to offer, and where the nearest one is. */
export type EmptyDay = {
    /** off: the master does not work; full: the day is taken; null: not known. */
    reason: 'off' | 'full' | null;
    /** The first day with free time after the chosen one, else the last before it. */
    nearest: string | null;
};

/**
 * Reads it from the days of GET /api/public/availability/days (one master, one service). A master whom the salon hides from online
 * booking is «off» there on every day: such an answer says nothing about his work.
 */
export function emptyDay(counts: ReadonlyMap<string, { state: string }> | null, day: string): EmptyDay {
    const state = counts?.get(day)?.state;
    if (!counts || !state || [...counts.values()].every((item) => item.state === 'off')) return { reason: null, nearest: null };
    const open = [...counts].filter(([key, item]) => item.state === 'open' && key !== day).map(([key]) => key).sort();
    return {
        reason: state === 'off' || state === 'full' ? state : null,
        nearest: open.find((key) => key > day) ?? open[open.length - 1] ?? null,
    };
}

/** The strip window when a branch has no hours row for that day. */
export const AVAILABILITY_DEFAULT_WINDOW: AvailabilityWindow = { start: '09:00', end: '21:00' };

/** The window is at least 4 hours long (8 cells). Its longest is the whole day (48): cut shorter, a branch open round the clock had «no free time» every evening. */
export const AVAILABILITY_MIN_WINDOW_HOURS = 4;

/** Business-local times «HH:MM»; `end` may be «24:00». */
export type AvailabilityWindow = { start: string; end: string };
export type FreeRange = { start: string; end: string };
export type HoursInterval = { start: string; end: string };

/** The working hours of a day without its breaks: 09:00–20:00 with a break at 13:00–14:00 is open 09:00–13:00 and 14:00–20:00. */
export function hoursWithoutBreaks(hours: readonly HoursInterval[], breaks: readonly HoursInterval[]): HoursInterval[] {
    return breaks.reduce<HoursInterval[]>((open, pause) => open.flatMap((item) => (pause.end <= item.start || pause.start >= item.end
        ? [item]
        : [{ start: item.start, end: pause.start }, { start: pause.end, end: item.end }].filter((part) => part.start < part.end))), [...hours]);
}

/** Dictionary keys of the strip's text alternative (ru/ky/en in both apps' `common` dictionaries). */
export type AvailabilityTextKey = 'availability.free' | 'availability.more' | 'availability.none';

const TIME_RE = /^([01]\d|2[0-4]):([0-5]\d)$/;

/** Minutes since midnight of «HH:MM» (up to «24:00»), or null when malformed. */
export function parseClockMinutes(value: string): number | null {
    const match = TIME_RE.exec(value);
    if (!match) return null;
    const minutes = Number(match[1]) * 60 + Number(match[2]);
    return minutes <= 24 * 60 ? minutes : null;
}

/** «HH:MM» of minutes since midnight (1440 → «24:00»). */
export function formatClockMinutes(minutes: number): string {
    const safe = Math.max(0, Math.min(24 * 60, Math.round(minutes)));
    return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(tz: string): Intl.DateTimeFormat {
    let formatter = formatters.get(tz);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-CA', {
            timeZone: tz,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
        });
        formatters.set(tz, formatter);
    }
    return formatter;
}

/** The business-local date («YYYY-MM-DD») and minutes since midnight of an instant in `tz`. */
export function localDayAndMinutes(instant: Date | string, tz: string): { day: string; minutes: number } | null {
    const date = typeof instant === 'string' ? new Date(instant) : instant;
    if (Number.isNaN(date.getTime())) return null;
    const parts: Record<string, string> = {};
    for (const part of formatterFor(tz).formatToParts(date)) parts[part.type] = part.value;
    const hour = Number(parts.hour) % 24;
    return {
        day: `${parts.year}-${parts.month}-${parts.day}`,
        minutes: hour * 60 + Number(parts.minute),
    };
}

/** The window's bounds in minutes, or null when it is malformed or empty. */
function windowMinutes(window: AvailabilityWindow): { start: number; end: number } | null {
    const start = parseClockMinutes(window.start);
    const end = parseClockMinutes(window.end);
    if (start === null || end === null || end <= start) return null;
    return { start, end };
}

/**
 * The strip window of a day: the working hours rounded out to whole hours, at least 4 of them.
 * No hours (no row or a closed day) → 09:00–21:00. A window shorter than 4 h grows at the end (or the
 * start near midnight).
 */
export function availabilityWindowFromHours(hours: HoursInterval[] | null | undefined): AvailabilityWindow {
    const bounds = (hours ?? [])
        .map((interval) => ({ start: parseClockMinutes(interval.start), end: parseClockMinutes(interval.end) }))
        .filter((interval): interval is { start: number; end: number } =>
            interval.start !== null && interval.end !== null && interval.end > interval.start);
    if (!bounds.length) return { ...AVAILABILITY_DEFAULT_WINDOW };
    let start = Math.floor(Math.min(...bounds.map((b) => b.start)) / 60) * 60;
    let end = Math.ceil(Math.max(...bounds.map((b) => b.end)) / 60) * 60;
    const min = AVAILABILITY_MIN_WINDOW_HOURS * 60;
    if (end - start < min) {
        end = Math.min(24 * 60, start + min);
        start = end - min;
    }
    return { start: formatClockMinutes(start), end: formatClockMinutes(end) };
}

/**
 * One character per 30-minute cell of `window` on business-local `day`: '1' when at least one start
 * falls in [cell start, cell end), else '0'. Starts on other days or outside the window are ignored.
 */
export function buildAvailabilityMask(
    startsUtc: readonly string[],
    window: AvailabilityWindow,
    day: string,
    tz: string,
): string {
    const bounds = windowMinutes(window);
    if (!bounds) return '';
    const cells = Math.ceil((bounds.end - bounds.start) / AVAILABILITY_CELL_MIN);
    const mask = new Array<string>(cells).fill('0');
    for (const start of startsUtc) {
        const local = localDayAndMinutes(start, tz);
        if (!local || local.day !== day) continue;
        if (local.minutes < bounds.start || local.minutes >= bounds.end) continue;
        mask[Math.floor((local.minutes - bounds.start) / AVAILABILITY_CELL_MIN)] = '1';
    }
    return mask.join('');
}

/** Consecutive free cells merged into ranges; a range ends where its last free cell ends. */
export function freeRanges(mask: string, window: AvailabilityWindow): FreeRange[] {
    const bounds = windowMinutes(window);
    if (!bounds) return [];
    const ranges: FreeRange[] = [];
    let open: number | null = null;
    for (let index = 0; index <= mask.length; index += 1) {
        const free = mask[index] === '1';
        if (free && open === null) open = index;
        if (!free && open !== null) {
            ranges.push({
                start: formatClockMinutes(bounds.start + open * AVAILABILITY_CELL_MIN),
                end: formatClockMinutes(Math.min(bounds.end, bounds.start + index * AVAILABILITY_CELL_MIN)),
            });
            open = null;
        }
    }
    return ranges;
}

/**
 * The strip's text alternative (direction §3.3): «Свободно 14:00–16:00, 17:00–19:00», more than `max`
 * ranges → the first `max` + «и ещё N», none → «Свободного времени нет». `t` is the app's translator;
 * `{ranges}` and `{count}` are filled here so any dictionary function works.
 */
export function formatFreeRanges(
    ranges: readonly FreeRange[],
    t: (key: AvailabilityTextKey) => string,
    max = 3,
): string {
    if (!ranges.length) return t('availability.none');
    const limit = Math.max(1, Math.floor(max));
    const shown = ranges.slice(0, limit).map((range) => `${range.start}–${range.end}`).join(', ');
    const text = t('availability.free').replace('{ranges}', shown);
    const rest = ranges.length - limit;
    return rest > 0 ? `${text} ${t('availability.more').replace('{count}', String(rest))}` : text;
}

/**
 * Where the «now» tick sits on the strip: 0..1 from the window start, or null when `day` is not today in
 * `tz` or now is outside the window.
 */
export function nowTickPosition(
    window: AvailabilityWindow,
    day: string,
    tz: string,
    now: Date = new Date(),
): number | null {
    const bounds = windowMinutes(window);
    const local = localDayAndMinutes(now, tz);
    if (!bounds || !local || local.day !== day) return null;
    if (local.minutes < bounds.start || local.minutes > bounds.end) return null;
    return (local.minutes - bounds.start) / (bounds.end - bounds.start);
}
