/**
 * «Такие же часы во все дни» of the branch hours (website BranchScheduleEditor, app BranchScheduleScreen): a new branch would
 * otherwise fill the same two times seven times over.
 */

type Range = { start: string; end: string };
type DayHours = { intervals: Range[]; breaks: Range[] };

const written = (day: DayHours): string =>
    [day.intervals, day.breaks].map((ranges) => ranges.map((range) => `${range.start}-${range.end}`).join(',')).join('|');

/** The day offered for the whole week: the first open one, while some other day differs from it; -1 when there is nothing to repeat. */
export function dayToRepeat(days: readonly DayHours[]): number {
    const index = days.findIndex((day) => day.intervals.length > 0);
    return index >= 0 && days.some((day) => written(day) !== written(days[index])) ? index : -1;
}

/** One opening time for several weekdays, as most businesses work: the hours of a new branch are asked this way. `days`: 0 = Sunday. */
export type SimpleHours = { start: string; end: string; days: number[] };
type WeekRow = DayHours & { day_of_week: number };

/** Monday first, Sunday (0) last: the order of the days in every hours form. */
export const WEEK_DAYS: readonly number[] = [1, 2, 3, 4, 5, 6, 0];
export const DEFAULT_SIMPLE_HOURS: SimpleHours = { start: '09:00', end: '20:00', days: [...WEEK_DAYS] };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** What stops the form: the times are not a range, or no day is chosen. */
export function simpleHoursProblem({ start, end, days }: SimpleHours): 'time' | 'days' | null {
    if (!TIME.test(start) || !TIME.test(end) || start >= end) return 'time';
    return days.length === 0 ? 'days' : null;
}

/** The seven rows the server saves: the chosen days with this one range, the others closed. */
export function simpleWeek({ start, end, days }: SimpleHours): WeekRow[] {
    return WEEK_DAYS.map((day) => ({ day_of_week: day, intervals: days.includes(day) ? [{ start, end }] : [], breaks: [] }));
}

/** A saved week as one opening time; null when its open days differ or have breaks, and when nothing is open. */
export function asSimpleHours(week: readonly WeekRow[]): SimpleHours | null {
    const open = week.filter((day) => day.intervals.length > 0);
    if (open.length === 0 || open.some((day) => day.breaks.length > 0 || day.intervals.length > 1 || written(day) !== written(open[0]))) return null;
    const { start, end } = open[0].intervals[0];
    return { start, end, days: WEEK_DAYS.filter((day) => open.some((row) => row.day_of_week === day)) };
}

/** Every day with the hours and breaks of one of them; the ranges are copies, so a later change of one day stays in that day. */
export function repeatDay<T extends DayHours>(days: readonly T[], index: number): T[] {
    const copy = (ranges: Range[]) => ranges.map(({ start, end }) => ({ start, end }));
    return days.map((day) => ({ ...day, intervals: copy(days[index].intervals), breaks: copy(days[index].breaks) }));
}
