import { isCycleLength } from '@shared-client/scheduleCycle';

import type { MobileI18nKey, Translate } from '../../i18n';
import type { BranchHoursWire } from './api';
import type { ScheduleDayPlan, TimeOff, TimeRange, WeekPlan } from './types';

/**
 * The published schedule: the checks of
 * apps/web/src/lib/scheduling/model.ts that the website's ScheduleEditor runs before publishing,
 * and the TimeOffEditor's date checks. The server checks again.
 */

export function validDate(value: string): boolean {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
        && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function validRanges(value: unknown): value is TimeRange[] {
    if (!Array.isArray(value) || value.length > 8) return false;
    let end = '';
    return value.every((range: TimeRange) => {
        if (!range || !/^([01]\d|2[0-3]):[0-5]\d$/.test(range.start)
            || !/^([01]\d|2[0-3]):[0-5]\d$/.test(range.end)
            || range.start >= range.end || range.start < end) return false;
        end = range.end;
        return true;
    });
}

export function validScheduleDay(day: ScheduleDayPlan | undefined): boolean {
    return !!day && validRanges(day.intervals) && validRanges(day.breaks)
        && day.breaks.every((pause) => day.intervals.some((range) => pause.start >= range.start && pause.end <= range.end));
}

/** `cycleLength`: a shift cycle of the regular schedule, days '1'..cycleLength (2 to 28). */
export type PublishBody = { kind: 'week' | 'day'; from: string; branchId: string; expectedRevision: number; days: WeekPlan; cycleLength?: number };

export function validPublishSchedule(input: PublishBody): boolean {
    if (!input || !['week', 'day'].includes(input.kind) || !validDate(input.from)
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.branchId)
        || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0
        || !input.days || Array.isArray(input.days)) return false;
    const cycle = input.cycleLength !== undefined;
    if (cycle && (input.kind !== 'week' || !isCycleLength(input.cycleLength))) return false;
    const keys = input.kind === 'day' ? ['day'] : Array.from({ length: cycle ? input.cycleLength as number : 7 }, (_, i) => String(i + 1));
    if (Object.keys(input.days).length !== keys.length) return false;
    return keys.every((key) => {
        const day = input.days[key];
        return validScheduleDay(day) && Object.keys(day).every((field) => field === 'intervals' || field === 'breaks');
    });
}

export function emptyWeek(): WeekPlan {
    return Object.fromEntries(Array.from({ length: 7 }, (_, i) => [String(i + 1), { intervals: [], breaks: [] }]));
}

export function emptyDay(): WeekPlan {
    return { day: { intervals: [], breaks: [] } };
}

const dayWorks = (day: ScheduleDayPlan | undefined) => !!day && day.intervals.length > 0;

/** True when the week has at least one working day. */
export function hasWorkingDays(days: WeekPlan): boolean {
    return Object.values(days).some(dayWorks);
}

/** Weekdays the master works now and would no longer work after saving `next`. */
export function lostWorkDays(current: WeekPlan, next: WeekPlan): string[] {
    return Object.keys(current).filter((key) => dayWorks(current[key]) && !dayWorks(next[key]));
}

/** Neighbouring weekdays with the same hours together: «Пн–Пт 10:00–19:00». */
export function groupWeek(week: WeekPlan): { from: string; to: string; intervals: TimeRange[] }[] {
    const groups: { from: string; to: string; intervals: TimeRange[] }[] = [];
    for (const key of Object.keys(emptyWeek())) {
        const { intervals } = week[key];
        const last = groups[groups.length - 1];
        if (last && JSON.stringify(last.intervals) === JSON.stringify(intervals)) last.to = key;
        else groups.push({ from: key, to: key, intervals });
    }
    return groups;
}

/** The short names of the ISO weekdays: «Пн» … «Вс». */
export const ISO_DAY_KEYS: Record<string, MobileI18nKey> = {
    '1': 'manageStaff.staff.schedule.dayOfWeek.monday',
    '2': 'manageStaff.staff.schedule.dayOfWeek.tuesday',
    '3': 'manageStaff.staff.schedule.dayOfWeek.wednesday',
    '4': 'manageStaff.staff.schedule.dayOfWeek.thursday',
    '5': 'manageStaff.staff.schedule.dayOfWeek.friday',
    '6': 'manageStaff.staff.schedule.dayOfWeek.saturday',
    '7': 'manageStaff.staff.schedule.dayOfWeek.sunday',
};

/** «10:00–15:00, 16:00–19:00». */
export const rangesText = (items: TimeRange[]) => items.map((range) => `${range.start}–${range.end}`).join(', ');

/** The week in words, a line per group: «Пн–Пт 10:00–19:00», «Сб 10:00–15:00», «Вс выходной». */
export function weekInWords(week: WeekPlan, t: Translate): string[] {
    return groupWeek(week).map(({ from, to, intervals }) => {
        const days = from === to ? t(ISO_DAY_KEYS[from]) : `${t(ISO_DAY_KEYS[from])}–${t(ISO_DAY_KEYS[to])}`;
        return `${days} ${intervals.length ? rangesText(intervals) : t('manageStaff.scheduling.off').toLowerCase()}`;
    });
}

export function sameDays(a: WeekPlan, b: WeekPlan): boolean {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length
        && keys.every((key) => !!b[key]
            && JSON.stringify([a[key].intervals, a[key].breaks]) === JSON.stringify([b[key].intervals, b[key].breaks]));
}

/**
 * Breaks as the server accepts them: a day in force carries the branch's breaks next to the master's
 * own, so the same lunch can come twice or lie outside the master's hours.
 */
function tidyBreaks(day: ScheduleDayPlan): TimeRange[] {
    const merged: TimeRange[] = [];
    for (const pause of [...day.breaks].sort((a, b) => a.start.localeCompare(b.start))) {
        const last = merged[merged.length - 1];
        if (last && pause.start <= last.end) last.end = pause.end > last.end ? pause.end : last.end;
        else merged.push({ ...pause });
    }
    return merged.flatMap((pause) => day.intervals
        .map((work) => ({ start: pause.start > work.start ? pause.start : work.start, end: pause.end < work.end ? pause.end : work.end }))
        .filter((part) => part.start < part.end));
}

/** The days of a schedule draft; null when the answer does not hold every day it must. */
export function draftDays(draft: { days?: WeekPlan | null } | null | undefined, kind: 'week' | 'day'): WeekPlan | null {
    const result = kind === 'week' ? emptyWeek() : emptyDay();
    for (const key of Object.keys(result)) {
        const day = draft?.days?.[key];
        if (!day || !Array.isArray(day.intervals) || !Array.isArray(day.breaks)) return null;
        const intervals = day.intervals.map(({ start, end }) => ({ start, end }));
        const breaks = day.breaks.map(({ start, end }) => ({ start, end }));
        result[key] = { intervals, breaks: kind === 'day' ? tidyBreaks({ intervals, breaks }) : breaks };
    }
    return result;
}

/** "Fill the draft from branch hours": branch rows (0 = Sunday) to ISO weekdays (Sunday = 7). */
export function weekFromBranchHours(rows: BranchHoursWire[]): WeekPlan {
    const draft = emptyWeek();
    for (const row of rows) {
        draft[String(row.day_of_week === 0 ? 7 : row.day_of_week)] = { intervals: row.intervals ?? [], breaks: row.breaks ?? [] };
    }
    return draft;
}

/** Opening hours of the branch on an ISO weekday (Sunday = 7); [] when it is closed that day. */
export function branchHoursOn(rows: BranchHoursWire[], isoDay: number): TimeRange[] {
    return rows.find((row) => row.day_of_week === isoDay % 7)?.intervals ?? [];
}

/**
 * Whether a day fits the open hours of the branch, as publish_staff_schedule checks it: every working range lies inside one opening
 * range. Times that are not filled in yet are no problem of the branch.
 */
export function branchFit(open: TimeRange[], day: ScheduleDayPlan): 'ok' | 'closed' | 'outside' {
    if (!dayWorks(day)) return 'ok';
    if (!open.length) return 'closed';
    return day.intervals.every((work) => !work.start || !work.end || open.some((range) => range.start <= work.start && range.end >= work.end)) ? 'ok' : 'outside';
}

export const cloneDay = (day: ScheduleDayPlan): ScheduleDayPlan => ({
    intervals: day.intervals.map((range) => ({ ...range })),
    breaks: day.breaks.map((range) => ({ ...range })),
});

/** The hours a day starts from when it becomes a working one: of the first filled working day, else of the branch that day, else empty times to fill in. */
export function startingHours(days: ScheduleDayPlan[], open?: TimeRange[] | null): ScheduleDayPlan {
    const filled = days.find((day) => dayWorks(day) && [...day.intervals, ...day.breaks].every((range) => range.start && range.end));
    return filled ? cloneDay(filled) : cloneDay({ intervals: open?.length ? open : [{ start: '', end: '' }], breaks: [] });
}

/** Date shifted by `days` (the period navigation moves two weeks). */
export function shiftYmd(ymd: string, days: number): string {
    const date = new Date(`${ymd}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

/** «Выйти раньше» is offered for an absence that began before today and is not over; «Отменить» covers one from today on. */
export function canEndTimeOffEarly(item: TimeOff, today: string): boolean {
    return !item.cancelled_at && item.kind !== 'day_off' && item.date_from < today && item.date_to >= today;
}

/** The TimeOffEditor's rule: from today or later, to on or after from, at most 365 days. */
export function validTimeOff(from: string, to: string, today: string): boolean {
    return !!from && !!to && validDate(from) && validDate(to) && from >= today && to >= from
        && (Date.parse(to) - Date.parse(from)) / 86_400_000 <= 365;
}
