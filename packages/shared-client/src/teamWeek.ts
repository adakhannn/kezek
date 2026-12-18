import { formatInTimeZone } from 'date-fns-tz';

import type { BookingToDecide } from './scheduleConflicts';

/**
 * «График» of the team (docs/design/SCHEDULE_SIMPLIFICATION.md, step 5): one week, a row per master, seven days. The answer of
 * GET /api/dashboard/schedule/week, read the same way by the website and the app.
 */

export type TeamRange = { start: string; end: string };

/** One resolved day of a master, as GET /api/staff/[id]/schedule answers it (schedule_effective_day). */
export type TeamDay = {
    date: string;
    branch_id: string | null;
    tz: string;
    source: 'legacy' | 'week' | 'day' | 'absence' | 'unconfigured';
    intervals: TeamRange[];
    breaks: TeamRange[];
    time_off_kind?: 'absence' | 'day_off';
    branch_closed?: boolean;
    branch_closed_until?: string;
    branch_closed_note?: string | null;
};

/**
 * `scheduleSet`: the master has a regular schedule with working hours (in force or planned) or still lives on the old rules.
 * An empty week counts as not set. `revision`: what a change of one of these days sends as expectedRevision.
 */
export type TeamMember = { id: string; name: string; branchId: string | null; revision: number; scheduleSet: boolean; days: TeamDay[] };

/** `daysOffSettings`: the day-off picks are on this server, so «Настройки выходных» is linked under the week. */
export type TeamWeek = {
    today: string;
    timezone: string;
    from: string;
    to: string;
    dates: string[];
    branches: { id: string; name: string }[];
    staff: TeamMember[];
    daysOffSettings: boolean;
};

/** What a cell says: hours, a day off by the schedule, taken off this date, the branch is closed, or no schedule. */
export type TeamCellState = 'works' | 'off' | 'not_working' | 'closed' | 'unset';

const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null);
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const SOURCES = ['legacy', 'week', 'day', 'absence', 'unconfigured'] as const;

function readRanges(value: unknown): TeamRange[] {
    return (Array.isArray(value) ? value : []).flatMap((item) => {
        const range = record(item);
        return range && typeof range.start === 'string' && typeof range.end === 'string' ? [{ start: range.start, end: range.end }] : [];
    });
}

function readDay(value: unknown, timezone: string): TeamDay | null {
    const row = record(value);
    if (!row || !YMD.test(text(row.date))) return null;
    const source = SOURCES.find((item) => item === row.source) ?? 'unconfigured';
    return {
        date: text(row.date),
        branch_id: typeof row.branch_id === 'string' ? row.branch_id : null,
        tz: text(row.tz) || timezone,
        source,
        intervals: readRanges(row.intervals),
        breaks: readRanges(row.breaks),
        ...(row.time_off_kind === 'day_off' || row.time_off_kind === 'absence' ? { time_off_kind: row.time_off_kind } : {}),
        ...(row.branch_closed === true ? {
            branch_closed: true,
            ...(YMD.test(text(row.branch_closed_until)) ? { branch_closed_until: text(row.branch_closed_until) } : {}),
            branch_closed_note: typeof row.branch_closed_note === 'string' && row.branch_closed_note.trim() ? row.branch_closed_note : null,
        } : {}),
    };
}

/** The `data` of GET /api/dashboard/schedule/week; what it cannot read is left out. */
export function readTeamWeek(body: unknown): TeamWeek | null {
    const answer = record(body);
    if (!answer || !YMD.test(text(answer.from)) || !YMD.test(text(answer.today))) return null;
    const timezone = text(answer.timezone) || 'Asia/Bishkek';
    const dates = (Array.isArray(answer.dates) ? answer.dates : []).filter((value): value is string => typeof value === 'string' && YMD.test(value));
    const staff = (Array.isArray(answer.staff) ? answer.staff : []).flatMap((value): TeamMember[] => {
        const row = record(value);
        if (!row || typeof row.id !== 'string' || !row.id) return [];
        const days = (Array.isArray(row.days) ? row.days : []).map((day) => readDay(day, timezone)).filter((day): day is TeamDay => day !== null);
        return [{
            id: row.id,
            name: text(row.name).trim(),
            branchId: typeof row.branchId === 'string' ? row.branchId : null,
            revision: typeof row.revision === 'number' && Number.isSafeInteger(row.revision) ? row.revision : 0,
            scheduleSet: row.scheduleSet === true,
            days,
        }];
    });
    const branches = (Array.isArray(answer.branches) ? answer.branches : []).flatMap((value) => {
        const row = record(value);
        return row && typeof row.id === 'string' ? [{ id: row.id, name: text(row.name) }] : [];
    });
    return {
        today: text(answer.today),
        timezone,
        from: text(answer.from),
        to: YMD.test(text(answer.to)) ? text(answer.to) : text(answer.from),
        dates,
        branches,
        staff,
        daysOffSettings: answer.daysOffSettings === true,
    };
}

/**
 * The state of a cell, in the order of the day's calculation: taken off this date (a vacation, a sick day; a picked day off reads as
 * a day off), the branch is closed, hours, no schedule, a day off by the schedule.
 */
export function teamCellState(day: TeamDay): TeamCellState {
    if (day.source === 'absence') return day.time_off_kind === 'day_off' ? 'off' : 'not_working';
    if (day.branch_closed) return 'closed';
    if (day.intervals.length) return 'works';
    return day.source === 'unconfigured' ? 'unset' : 'off';
}

/** A day of today or later that is not under a closed branch opens the day card. */
export function teamDayEditable(day: TeamDay, today: string): boolean {
    return day.date >= today && !day.branch_closed;
}

/** First start and last end of a working day: «10:00» and «19:00» in a narrow cell; null on a day without hours. */
export function teamDaySpan(day: TeamDay): { start: string; end: string } | null {
    if (!day.intervals.length) return null;
    return { start: day.intervals[0].start, end: day.intervals[day.intervals.length - 1].end };
}

/** `ymd` shifted by `days` calendar days. */
export function shiftTeamWeek(ymd: string, days: number): string {
    const [year, month, day] = ymd.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Monday (YYYY-MM-DD) of the week of a business date. */
export function mondayOf(ymd: string): string {
    const [year, month, day] = ymd.split('-').map(Number);
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    return shiftTeamWeek(ymd, weekday === 0 ? -6 : 1 - weekday);
}

/** The key of a cell. */
export const teamCellKey = (staffId: string, date: string) => `${staffId}|${date}`;

/**
 * Cells with bookings in «Нужно решить», by the master and the business date of the visit: they are outlined. Only the bookings the
 * list carries (the first 20); the red block above says how many there are in all.
 */
export function cellsToDecide(bookings: readonly BookingToDecide[], timeZone: string): Map<string, number> {
    const cells = new Map<string, number>();
    for (const booking of bookings) {
        if (!booking.staff_id) continue;
        const key = teamCellKey(booking.staff_id, formatInTimeZone(new Date(booking.start_at), booking.timezone || timeZone, 'yyyy-MM-dd'));
        cells.set(key, (cells.get(key) ?? 0) + 1);
    }
    return cells;
}
