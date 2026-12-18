/**
 * Shift cycles of the regular schedule (docs/design/SCHEDULE_SIMPLIFICATION.md, step 7; migrations 20261231350000/350100):
 * 2/2, 3/3 or the owner's own cycle of N days. The server keeps a cycle as days '1'..'N' counted from the date it starts on
 * (effective_from): the day of the cycle on a date is (date − start) % N + 1. The forms of the website and the app show a cycle
 * by its «first working day» and save it from today or that day, turned so that every date keeps its day of the cycle.
 */

export type CycleRange = { start: string; end: string };
export type CycleDay = { intervals: CycleRange[]; breaks: CycleRange[] };
export type CycleDays = Record<string, CycleDay>;
export type CyclePreset = '2/2' | '3/3' | 'custom';

export const CYCLE_MIN_LENGTH = 2;
export const CYCLE_MAX_LENGTH = 28;
/** Working and free days of the ready-made cycles. */
export const CYCLE_PRESETS: Record<Exclude<CyclePreset, 'custom'>, { work: number; off: number }> = {
    '2/2': { work: 2, off: 2 },
    '3/3': { work: 3, off: 3 },
};

const DAY_MS = 86_400_000;
const noon = (ymd: string) => Date.parse(`${ymd}T12:00:00Z`);
const mod = (value: number, length: number) => ((value % length) + length) % length;
const offDay = (): CycleDay => ({ intervals: [], breaks: [] });
const copyDay = (day: CycleDay): CycleDay => ({ intervals: day.intervals.map((r) => ({ ...r })), breaks: day.breaks.map((r) => ({ ...r })) });
const works = (day: CycleDay | undefined) => !!day && day.intervals.length > 0;

export function isCycleLength(value: unknown): value is number {
    return Number.isInteger(value) && (value as number) >= CYCLE_MIN_LENGTH && (value as number) <= CYCLE_MAX_LENGTH;
}

/** Whole days from `from` to `to` (business dates YYYY-MM-DD); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
    return Math.round((noon(to) - noon(from)) / DAY_MS);
}

export function addDaysYmd(ymd: string, days: number): string {
    return new Date(noon(ymd) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The day of the cycle (1..N) on `date` for a cycle whose day 1 is `start`; dates before it count backwards. */
export function cycleDayNumber(date: string, start: string, length: number): number {
    return mod(daysBetween(start, date), length) + 1;
}

/** The days moved by `shift`: day j of the result is day j + shift of `days`, around the cycle. */
export function rotateCycle(days: CycleDays, length: number, shift: number): CycleDays {
    return Object.fromEntries(Array.from({ length }, (_, i) => [String(i + 1), copyDay(days[String(mod(i + shift, length) + 1)] ?? offDay())]));
}

/** The days to save from `from` (today or later) so that `start` stays day 1 of the cycle. */
export function cycleDaysFrom(days: CycleDays, length: number, start: string, from: string): CycleDays {
    return rotateCycle(days, length, daysBetween(start, from));
}

/** The date a cycle starting on `start` is saved from: that day, or today when it is already past. */
export function cycleSaveFrom(start: string, today: string): string {
    return start > today ? start : today;
}

/**
 * A saved cycle (days counted from `savedFrom`) as the form shows it: day 1 is the first working day after a day off, and the
 * «first working day» is the latest such date not after `today` (or the first one when the cycle has not started yet).
 */
export function cycleForEditing(days: CycleDays, length: number, savedFrom: string, today: string): { days: CycleDays; start: string } {
    let shift = 0;
    for (let i = 0; i < length; i += 1) {
        if (works(days[String(i + 1)]) && !works(days[String(mod(i - 1, length) + 1)])) { shift = i; break; }
    }
    const first = addDaysYmd(savedFrom, shift);
    // In force already: the latest day 1 not after today (it may lie before savedFrom: the count is the same around the cycle).
    const start = savedFrom <= today ? addDaysYmd(today, -mod(daysBetween(first, today), length)) : first;
    return { days: rotateCycle(days, length, shift), start };
}

/** `work` working days with `hours`, then `off` free days. */
export function presetCycleDays(work: number, off: number, hours: CycleDay): CycleDays {
    return Object.fromEntries(Array.from({ length: work + off }, (_, i) => [String(i + 1), i < work ? copyDay(hours) : offDay()]));
}

/** Which ready-made cycle the days are (by working and free days only), else 'custom'. */
export function cyclePresetOf(days: CycleDays, length: number): CyclePreset {
    for (const [name, { work, off }] of Object.entries(CYCLE_PRESETS) as [Exclude<CyclePreset, 'custom'>, { work: number; off: number }][]) {
        if (length === work + off && Array.from({ length }, (_, i) => works(days[String(i + 1)]) === i < work).every(Boolean)) return name;
    }
    return 'custom';
}

/** Days 1..length: the ones there are kept, new ones are free days. */
export function resizeCycle(days: CycleDays, length: number): CycleDays {
    return Object.fromEntries(Array.from({ length }, (_, i) => [String(i + 1), copyDay(days[String(i + 1)] ?? offDay())]));
}

/** Every day 1..length of an answer, or null when one is missing or malformed. */
export function wholeCycle(value: unknown, length: number): CycleDays | null {
    const days = value as CycleDays | null | undefined;
    if (!days || typeof days !== 'object' || !isCycleLength(length) || Object.keys(days).length !== length) return null;
    const result: CycleDays = {};
    for (let i = 1; i <= length; i += 1) {
        const day = days[String(i)];
        if (!day || !Array.isArray(day.intervals) || !Array.isArray(day.breaks)) return null;
        result[String(i)] = copyDay(day);
    }
    return result;
}

/** `count` dates from `from`: the day of the cycle and whether it is a working day (before branch hours, absences and closures). */
export function cyclePreview(days: CycleDays, length: number, start: string, from: string, count: number): { date: string; day: number; works: boolean }[] {
    return Array.from({ length: count }, (_, i) => {
        const date = addDaysYmd(from, i);
        const day = cycleDayNumber(date, start, length);
        return { date, day, works: works(days[String(day)]) };
    });
}

/** Working days of the cycle. */
export function cycleWorkCount(days: CycleDays, length: number): number {
    return Array.from({ length }, (_, i) => days[String(i + 1)]).filter(works).length;
}
