import { formatDateInText, formatLocalizedDate, KY_WEEKDAYS_SHORT } from '@/lib/kyDateFormat';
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

/** The date alone, for «С 1 февраля: другой график»; the year only when it is not `today`'s. */
export function formatScheduleDate(ymd: string, locale: string, today: string): string {
    return formatDateInText(new Date(`${ymd}T12:00:00Z`), locale, {
        day: 'numeric', month: 'long', ...(ymd.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }), timeZone: 'UTC',
    });
}

/** «Пн», «Дш», "Mon" of an ISO weekday. */
export function formatIsoWeekdayShort(key: string, locale: string): string {
    if (locale === 'ky') return KY_WEEKDAYS_SHORT[Number(key) - 1];
    // 4 January 2026 is a Sunday, so the ISO weekday is the offset from it.
    const name = formatLocalizedDate(new Date(Date.UTC(2026, 0, 4 + Number(key))), locale, { weekday: 'short', timeZone: 'UTC' });
    return name.charAt(0).toUpperCase() + name.slice(1);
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

/** True when the week has at least one working day. */
export function hasWorkingDays(week: WeekPlan): boolean {
    return Object.values(week).some(day => day.intervals.length > 0);
}

/** Weekdays the master works now and would no longer work after saving `next`. */
export function lostWorkDays(current: WeekPlan, next: WeekPlan): string[] {
    return Object.keys(current).filter(key => current[key].intervals.length > 0 && !next[key]?.intervals.length);
}

/** Neighbouring weekdays with the same hours together: «Пн–Пт 10:00–19:00». */
export function groupWeek(week: WeekPlan): { from: string; to: string; hours: string }[] {
    const groups: { from: string; to: string; hours: string }[] = [];
    for (const key of Object.keys(emptyWeek())) {
        const hours = rangesLabel(week[key].intervals);
        const last = groups[groups.length - 1];
        if (last && last.hours === hours) last.to = key;
        else groups.push({ from: key, to: key, hours });
    }
    return groups;
}

/** Every weekday of a week that was read; null when the answer is not a whole week. */
export function wholeWeek(value: unknown): WeekPlan | null {
    const week = value as WeekPlan | null | undefined;
    const keys = Object.keys(emptyWeek());
    if (!week || !keys.every(key => Array.isArray(week[key]?.intervals) && Array.isArray(week[key]?.breaks))) return null;
    return Object.fromEntries(keys.map(key => [key, cloneDay(week[key])]));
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
