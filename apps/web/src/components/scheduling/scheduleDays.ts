import { formatLocalizedDate } from '@/lib/kyDateFormat';
import { addDaysYmd } from '@/lib/scheduling/businessWeek';
import { emptyWeek, type ScheduleDay, type TimeRange, type WeekPlan } from '@/lib/scheduling/model';

export { addDaysYmd };

/** ISO weekday (Monday 1 … Sunday 7) of a business date `YYYY-MM-DD`. */
export function isoWeekday(ymd: string): number {
    const day = new Date(`${ymd}T12:00:00Z`).getUTCDay();
    return day === 0 ? 7 : day;
}

/** A business date for people: «пт, 5 декабря» (short) or «Пятница, 5 декабря» (long). */
export function formatScheduleDay(ymd: string, locale: string, style: 'short' | 'long' = 'short'): string {
    const text = formatLocalizedDate(new Date(`${ymd}T12:00:00Z`), locale, {
        weekday: style, day: 'numeric', month: 'long', timeZone: 'UTC',
    });
    return style === 'long' ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** «10:00–15:00, 16:00–19:00». */
export function rangesLabel(ranges: TimeRange[]): string {
    return ranges.map(range => `${range.start}–${range.end}`).join(', ');
}

export function cloneDay(day: ScheduleDay): ScheduleDay {
    return { intervals: day.intervals.map(range => ({ ...range })), breaks: day.breaks.map(range => ({ ...range })) };
}

/** True when every working and break range has both times filled in. */
export function dayTimesFilled(day: ScheduleDay): boolean {
    return [...day.intervals, ...day.breaks].every(range => Boolean(range.start && range.end));
}

/** Branch hours rows of GET /api/branches/[id]/schedule (day_of_week: 0 = Sunday). */
export type BranchHoursRow = { day_of_week: number; intervals?: TimeRange[] | null; breaks?: TimeRange[] | null };

/** Opening hours of the branch on an ISO weekday; [] when it is closed that day. */
export function branchHoursOn(rows: BranchHoursRow[], isoDay: number): TimeRange[] {
    return rows.find(row => row.day_of_week === isoDay % 7)?.intervals ?? [];
}

/**
 * Whether the master's hours fit the branch, as publish_staff_schedule checks it: every working
 * range lies inside one opening range of that weekday. `closed`: the branch does not open that day.
 */
export function branchFit(rows: BranchHoursRow[], isoDay: number, day: ScheduleDay): 'ok' | 'closed' | 'outside' {
    if (!day.intervals.length) return 'ok';
    const open = branchHoursOn(rows, isoDay);
    if (!open.length) return 'closed';
    return day.intervals.every(work => open.some(range => range.start <= work.start && range.end >= work.end)) ? 'ok' : 'outside';
}

/** Branch hours as a week plan (ISO weekday keys); closed days have no intervals. */
export function branchRowsToWeek(rows: BranchHoursRow[]): WeekPlan {
    const week = emptyWeek();
    for (const row of rows) {
        week[String(row.day_of_week === 0 ? 7 : row.day_of_week)] = {
            intervals: (row.intervals ?? []).map(range => ({ ...range })),
            breaks: (row.breaks ?? []).map(range => ({ ...range })),
        };
    }
    return week;
}
