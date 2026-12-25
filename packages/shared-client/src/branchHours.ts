import { parseClockMinutes, type HoursInterval } from './availability';
import { closedDaysNotices, closureOn, type ClosedTextKey, type ClosurePeriod } from './branchClosures';
import { formatWeekdayShort, type VisitLocale } from './visitFormat';

/**
 * The working hours of a branch by weekday, as its row on the salon page shows them on the website and in the app: «Пн–Пт 09:00–20:00»,
 * «Сб 10:00–18:00», «Вс выходной», and the dates it is closed for within the next two weeks. Pure: no React, no Supabase.
 */

/** `branch_working_hours` of one branch: weekday (0 = Sunday) → intervals. */
export type WeekHours = Partial<Record<number, readonly HoursInterval[]>>;

export type HoursLine = {
    /** «Пн–Пт», «Сб». */
    days: string;
    /** The line is for the whole week: «Ежедневно» instead of the days. */
    daily: boolean;
    /** «09:00–13:00, 14:00–18:00»; null on a day off. */
    hours: string | null;
    /** Round the clock: «круглосуточно» instead of «00:00–23:59». */
    allDay: boolean;
    /** The line has today in it. */
    today: boolean;
};

/** Monday first, as people read a timetable here. */
const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;

function dayText(intervals: readonly HoursInterval[] | undefined): string | null {
    const text = (intervals ?? [])
        .map((item) => ({ start: parseClockMinutes(item.start.slice(0, 5)), end: parseClockMinutes(item.end.slice(0, 5)), text: `${item.start.slice(0, 5)}–${item.end.slice(0, 5)}` }))
        .filter((item) => item.start !== null && item.end !== null && item.end > item.start)
        .sort((a, b) => a.start! - b.start!)
        .map((item) => item.text)
        .join(', ');
    return text || null;
}

/** Midnight to midnight. A time field ends at 23:59, so that is how a branch open round the clock is saved. */
export function isAllDay(intervals: readonly HoursInterval[] | null | undefined): boolean {
    return (intervals ?? []).some((item) => parseClockMinutes(item.start.slice(0, 5)) === 0 && (parseClockMinutes(item.end.slice(0, 5)) ?? 0) >= 23 * 60 + 59);
}

/** Weekday (0 = Sunday) of a calendar day «YYYY-MM-DD». */
export function weekdayOfDay(day: string): number {
    return new Date(`${day}T00:00:00Z`).getUTCDay();
}

/**
 * The week in as few lines as it has different days in a row. Empty when the branch has no hours at all: then the page says nothing
 * rather than «выходной» for the whole week.
 */
export function weekHoursLines(hours: WeekHours | null | undefined, locale: VisitLocale, today: string): HoursLine[] {
    const days = WEEK.map((weekday) => ({ weekday, text: dayText(hours?.[weekday]) }));
    if (!days.some((day) => day.text)) return [];
    const runs: { text: string | null; weekdays: number[] }[] = [];
    for (const { weekday, text } of days) {
        const last = runs[runs.length - 1];
        if (last && last.text === text) last.weekdays.push(weekday);
        else runs.push({ text, weekdays: [weekday] });
    }
    const now = weekdayOfDay(today);
    return runs.map(({ text, weekdays }) => {
        const first = formatWeekdayShort(weekdays[0], locale);
        return {
            days: weekdays.length === 1 ? first : `${first}–${formatWeekdayShort(weekdays[weekdays.length - 1], locale)}`,
            daily: weekdays.length === WEEK.length,
            hours: text,
            allDay: isAllDay(hours?.[weekdays[0]]),
            today: weekdays.includes(now),
        };
    });
}

/** How far ahead a closed date is worth a line: the days a client can book. */
const CLOSURES_AHEAD_DAYS = 14;

/** What the row says about closed dates within the next two weeks: «Филиал закрыт 31 дек. – 2 янв.» and the salon's words. */
export function closuresAheadNotices(
    periods: readonly ClosurePeriod[] | null | undefined,
    today: string,
    locale: VisitLocale,
    t: (key: ClosedTextKey) => string,
    now: Date = new Date(),
): { text: string; note: string | null }[] {
    if (!periods?.length) return [];
    const first = Date.parse(`${today}T00:00:00Z`);
    const days = Array.from({ length: CLOSURES_AHEAD_DAYS }, (_, index) => {
        const day = new Date(first + index * 86_400_000).toISOString().slice(0, 10);
        return { day, closure: closureOn(periods, day) };
    });
    return closedDaysNotices(days, today, locale, t, now);
}
