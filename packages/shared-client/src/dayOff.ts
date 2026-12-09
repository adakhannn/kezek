/**
 * Staff day-off picks (day-off CONTRACT §6): the HTTP shapes shared by the website, the app and tests.
 * Pure types, constants and one guard; no runtime dependencies. The server maps the snake_case RPC
 * results to these camelCase shapes (apps/web/src/lib/dayOff/dayOffMappers.ts).
 */

export const DAY_OFF_MODES = ['fixed', 'pick'] as const;
export type DayOffMode = (typeof DAY_OFF_MODES)[number];

export const DAY_OFF_ERROR_CODES = [
    'day_off_disabled', 'day_off_mode_fixed', 'day_off_past', 'day_off_frozen', 'day_off_not_open',
    'day_off_not_working_day', 'day_off_quota', 'day_off_taken', 'day_off_has_bookings', 'day_off_stale',
    'day_off_overlap', 'day_off_occupied', 'day_off_busy',
] as const;
export type DayOffErrorCode = (typeof DAY_OFF_ERROR_CODES)[number];

export function isDayOffErrorCode(value: unknown): value is DayOffErrorCode {
    return typeof value === 'string' && (DAY_OFF_ERROR_CODES as readonly string[]).includes(value);
}

export type DayOffCellState =
    | 'mine' | 'free' | 'taken' | 'over_rule' | 'not_working' | 'frozen' | 'not_open' | 'past' | 'has_bookings';

export type DayOffOccupantKind = 'picked' | 'assigned' | 'absence' | 'fixed';

export type DayOffOccupant = {
    staffId: string;
    name: string;
    kind: DayOffOccupantKind;
    branchId: string | null;
    branchName: string | null;
    forced: boolean;
    /** Manager board only. */
    claimId?: string;
};

export type DayOffWindow = {
    /** ISO instant (server clock). */
    now: string;
    /** businesses.tz */
    timeZone: string;
    /** YYYY-MM-DD, business-local. */
    today: string;
    currentWeekStart: string;
    nextWeekStart: string;
    /** ISO instant: current Monday + opens_at. */
    opensAt: string;
    isOpen: boolean;
    /** ISO instant: next Monday 00:00 local. */
    freezesAt: string;
};

export type DayOffGroup = {
    /** Sorted branch ids joined by ','. */
    key: string;
    branches: { id: string; name: string }[];
    /** Masters that link the branches. */
    via: { staffId: string; name: string }[];
};

export type DayOffCell = {
    date: string;
    isoWeekday: 1 | 2 | 3 | 4 | 5 | 6 | 7;
    state: DayOffCellState;
    occupants: DayOffOccupant[];
    mine: { claimId: string; source: 'self' | 'manager'; forced: boolean } | null;
    /** Own active bookings (master board); 0 on the team board. */
    bookingsCount: number;
    canPick: boolean;
    canCancel: boolean;
};

export type DayOffWeek = {
    weekStart: string;
    /** W+1 and open. */
    editable: boolean;
    /** Own active claims this week. */
    used: number;
    group: DayOffGroup | null;
    /** 7 cells, Mon..Sun. */
    days: DayOffCell[];
};

export type DayOffMasterBoard = {
    enabled: boolean;
    mode: DayOffMode;
    quotaPerWeek: number;
    window: DayOffWindow;
    /** [W, W+1] */
    weeks: [DayOffWeek, DayOffWeek];
};

export type DayOffTeamStaff = {
    staffId: string;
    name: string;
    mode: DayOffMode;
    modeIsDefault: boolean;
    quotaPerWeek: number;
    quotaIsDefault: boolean;
    used: number;
    /** Pick-mode master whose week template still has days off. */
    hasFixedDaysOff: boolean;
};

export type DayOffTeamGroup = DayOffGroup & {
    staffIds: string[];
    days: { date: string; branchClosed: boolean; conflict: boolean; occupants: DayOffOccupant[] }[];
};

export type DayOffConflict = { date: string; groupKey: string; occupants: DayOffOccupant[] };

export type DayOffSettings = {
    enabled: boolean;
    /** "10:00", read-only in v1. */
    opensAt: string;
    defaultMode: DayOffMode;
    defaultQuota: number;
};

export type DayOffTeamBoard = {
    enabled: boolean;
    settings: DayOffSettings;
    window: DayOffWindow;
    weekStart: string;
    frozen: boolean;
    groups: DayOffTeamGroup[];
    conflicts: DayOffConflict[];
    staff: DayOffTeamStaff[];
};

export type DayOffClaimResult = {
    claimId: string;
    date: string;
    repeat: boolean;
    forced: boolean;
    frozen: boolean;
    groupBranchIds: string[];
};

export type DayOffBooking = {
    id: string;
    startAt: string;
    endAt: string;
    serviceName: string | null;
    clientName: string | null;
};

export type DayOffErrorDetails = {
    day_off_mode_fixed: { mode: DayOffMode; quota: number };
    day_off_frozen: { freezesAt: string };
    day_off_not_open: { opensAt: string };
    day_off_not_working_day: { source: 'unconfigured' | 'absence' | 'week' | 'day' | 'legacy' };
    day_off_quota: { quota: number; used: number; weekStart: string };
    day_off_taken: { occupants: DayOffOccupant[] };
    day_off_has_bookings: { bookings: DayOffBooking[] };
    day_off_overlap: { days: string[] };
    day_off_occupied: { days: { date: string; occupants: DayOffOccupant[] }[] };
};

export type DayOffLogAction =
    | 'picked' | 'assigned' | 'cancelled' | 'released' | 'auto_released' | 'kept_over_rule'
    | 'absence_over_rule' | 'mode_changed' | 'quota_changed' | 'settings_changed';

export type DayOffLogItem = {
    id: number;
    at: string;
    action: DayOffLogAction;
    staffId: string | null;
    staffName: string | null;
    day: string | null;
    /** null = system */
    actorName: string | null;
    actorIsManager: boolean;
    frozen: boolean;
    forced: boolean;
};

export const DAY_OFF_PUSH_EVENTS = [
    'day_freed', 'assigned_by_manager', 'released_by_manager', 'frozen_week_changed', 'weekly_summary',
] as const;
export type DayOffPushEvent = (typeof DAY_OFF_PUSH_EVENTS)[number];

export type DayOffPushData = {
    type: 'day_off';
    event: DayOffPushEvent;
    bizId: string;
    staffId?: string;
    day?: string;
};
