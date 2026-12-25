import { isCycleLength } from '@shared-client/scheduleCycle';

/** Public contract for the explicit scheduling model. Dates are business-local dates. */
export type TimeRange = { start: string; end: string };
export type ScheduleDay = { intervals: TimeRange[]; breaks: TimeRange[] };
export type WeekPlan = Record<string, ScheduleDay>; // ISO weekday: Monday=1, Sunday=7; of a shift cycle, its days 1..N
export type PublishSchedule = {
    kind: 'week' | 'day';
    from: string;
    branchId: string;
    expectedRevision: number;
    days: WeekPlan;
    /** A shift cycle of the regular schedule (20261231350000): 2..28 days, `days` keyed '1'..'N' with day 1 on `from`. */
    cycleLength?: number;
};
export type EffectiveDay = ScheduleDay & {
    date: string;
    branch_id: string | null;
    tz: string;
    source: 'week' | 'day' | 'absence' | 'unconfigured';
    /**
     * Only with source 'absence': a picked or assigned day off, or a vacation, sick day and the like.
     * A separate field because installed apps know these sources only.
     */
    time_off_kind?: 'absence' | 'day_off';
    /** The branch is closed for this day (20261231310000): no hours, whatever the schedule under it says. `source` stays as it was. */
    branch_closed?: boolean;
    branch_closed_until?: string;
    branch_closed_note?: string | null;
};
/** A regular week saved for a later date; it replaces the current one from `from` on. */
export type PlannedWeek = { from: string; branchId: string; days: WeekPlan; cycleLength?: number | null };
export type ScheduleSnapshot = {
    revision: number;
    timezone: string;
    today: string;
    days: EffectiveDay[];
};

/**
 * Which regular weeks win, as schedule_planned_day decides since 20261231340000: of the weeks that have started the last
 * saved (highest revision) is in force. `current` is the week in force on `today`; `planned` are the weeks that start
 * later and take over on their date, the soonest first. A planned week is overridden from the start when a week saved
 * after it starts on or before its date.
 */
export function winningWeeks<T extends { effective_from: string; revision: number }>(rows: T[], today: string): { current: T | null; planned: T[] } {
    const wins = (row: T) => rows.every((other) => other === row || other.effective_from > row.effective_from || other.revision < row.revision);
    const started = rows.filter((row) => row.effective_from <= today);
    const current = started.reduce<T | null>((best, row) => (!best || row.revision > best.revision ? row : best), null);
    const planned = rows.filter((row) => row.effective_from > today && wins(row))
        .sort((a, b) => a.effective_from.localeCompare(b.effective_from));
    return { current, planned };
}

export function validDate(value: string): boolean {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function validateRanges(value: unknown): value is TimeRange[] {
    if (!Array.isArray(value) || value.length > 8) return false;
    let end = '';
    return value.every((range) => {
        if (!range || !/^([01]\d|2[0-3]):[0-5]\d$/.test(range.start) ||
            !/^([01]\d|2[0-3]):[0-5]\d$/.test(range.end) ||
            range.start >= range.end || range.start < end) return false;
        end = range.end;
        return true;
    });
}

export function validatePublishSchedule(value: unknown): asserts value is PublishSchedule {
    const input = value as PublishSchedule;
    if (!input || !['week', 'day'].includes(input.kind) || !validDate(input.from) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.branchId) ||
        !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 ||
        !input.days || Array.isArray(input.days)) throw new Error('SCHEDULE_INVALID');
    if (input.cycleLength !== undefined && (input.kind !== 'week' || !isCycleLength(input.cycleLength))) throw new Error('SCHEDULE_INVALID');
    const keys = input.kind === 'day' ? ['day'] : Array.from({ length: input.cycleLength ?? 7 }, (_, i) => String(i + 1));
    if (Object.keys(input.days).length !== keys.length) throw new Error('SCHEDULE_INVALID');
    for (const key of keys) {
        const day = input.days[key];
        validateScheduleDay(day);
        // Internal reset markers may only be written by the dedicated reset operation.
        if (Object.keys(day).some(field => field !== 'intervals' && field !== 'breaks')) {
            throw new Error('SCHEDULE_INVALID');
        }
    }
}

export function validateScheduleDay(value: unknown): asserts value is ScheduleDay {
    const day = value as ScheduleDay;
    if (!day || !validateRanges(day.intervals) || !validateRanges(day.breaks) ||
        day.breaks.some(pause => !day.intervals.some(range =>
            pause.start >= range.start && pause.end <= range.end))) throw new Error('SCHEDULE_INVALID');
}

export function emptyWeek(): WeekPlan {
    return Object.fromEntries(Array.from({ length: 7 }, (_, i) => [String(i + 1), { intervals: [], breaks: [] }]));
}

/** True when the week has at least one working day. */
export function hasWorkingDays(week: WeekPlan): boolean {
    return Object.values(week).some(day => day.intervals.length > 0);
}

/** Branch hours rows of GET /api/branches/[id]/schedule (day_of_week: 0 = Sunday). */
export type BranchHoursRow = { day_of_week: number; intervals?: TimeRange[] | null; breaks?: TimeRange[] | null };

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
