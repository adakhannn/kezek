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

/** Every day with the hours and breaks of one of them; the ranges are copies, so a later change of one day stays in that day. */
export function repeatDay<T extends DayHours>(days: readonly T[], index: number): T[] {
    const copy = (ranges: Range[]) => ranges.map(({ start, end }) => ({ start, end }));
    return days.map((day) => ({ ...day, intervals: copy(days[index].intervals), breaks: copy(days[index].breaks) }));
}
