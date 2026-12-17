import type {
    DayOffBooking,
    DayOffCell,
    DayOffCellState,
    DayOffClaimResult,
    DayOffConflict,
    DayOffGroup,
    DayOffLogAction,
    DayOffLogItem,
    DayOffMasterBoard,
    DayOffMode,
    DayOffOccupant,
    DayOffOccupantKind,
    DayOffSettings,
    DayOffTeamBoard,
    DayOffTeamGroup,
    DayOffTeamStaff,
    DayOffWeek,
    DayOffWindow,
} from '@shared-client/dayOff';

/**
 * snake_case jsonb of the day-off RPCs (migration 20261224090100) -> the camelCase HTTP shapes of
 * @shared-client/dayOff (day-off CONTRACT §1, §3.4-§3.5, §6). One mapper per RPC result; every field
 * is copied explicitly, so a column added in SQL never leaks into the API by accident (the absence
 * `reason` in particular). A result that is not an object throws: the caller answers 500.
 */

type Json = Record<string, unknown>;

export class DayOffShapeError extends Error {
    constructor(what: string) {
        super(`Unexpected day-off result: ${what}`);
        this.name = 'DayOffShapeError';
    }
}

function rec(value: unknown, what: string): Json {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DayOffShapeError(what);
    return value as Json;
}

function list(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function str(value: unknown): string {
    return typeof value === 'string' ? value : value == null ? '' : String(value);
}

function strOrNull(value: unknown): string | null {
    return typeof value === 'string' ? value : value == null ? null : String(value);
}

function num(value: unknown): number {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
}

function bool(value: unknown): boolean {
    return value === true;
}

function mode(value: unknown): DayOffMode {
    return value === 'pick' ? 'pick' : 'fixed';
}

const OCCUPANT_KINDS: readonly DayOffOccupantKind[] = ['picked', 'assigned', 'absence', 'fixed'];
const CELL_STATES: readonly DayOffCellState[] = ['mine', 'free', 'taken', 'over_rule', 'not_working', 'frozen', 'not_open', 'past', 'has_bookings'];
const LOG_ACTIONS: readonly DayOffLogAction[] = [
    'picked', 'assigned', 'cancelled', 'released', 'auto_released', 'kept_over_rule', 'absence_over_rule',
    'mode_changed', 'quota_changed', 'settings_changed',
];

function oneOf<T extends string>(value: unknown, allowed: readonly T[], what: string): T {
    if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T;
    throw new DayOffShapeError(what);
}

export function mapOccupant(value: unknown): DayOffOccupant {
    const o = rec(value, 'occupant');
    const occupant: DayOffOccupant = {
        staffId: str(o.staff_id),
        name: str(o.name),
        kind: oneOf(o.kind, OCCUPANT_KINDS, 'occupant.kind'),
        branchId: strOrNull(o.branch_id),
        branchName: strOrNull(o.branch_name),
        forced: bool(o.forced),
    };
    if (typeof o.claim_id === 'string') occupant.claimId = o.claim_id;
    return occupant;
}

export function mapOccupants(value: unknown): DayOffOccupant[] {
    return list(value).map(mapOccupant);
}

export function mapWindow(value: unknown): DayOffWindow {
    const w = rec(value, 'window');
    return {
        now: str(w.now),
        timeZone: str(w.time_zone),
        today: str(w.today),
        currentWeekStart: str(w.current_week_start),
        nextWeekStart: str(w.next_week_start),
        opensAt: str(w.opens_at),
        isOpen: bool(w.is_open),
        freezesAt: str(w.freezes_at),
    };
}

function mapGroup(value: unknown): DayOffGroup {
    const g = rec(value, 'group');
    return {
        key: str(g.key),
        branches: list(g.branches).map((b) => { const x = rec(b, 'group.branch'); return { id: str(x.id), name: str(x.name) }; }),
        via: list(g.via).map((v) => { const x = rec(v, 'group.via'); return { staffId: str(x.staff_id), name: str(x.name) }; }),
    };
}

function mapCell(value: unknown): DayOffCell {
    const c = rec(value, 'cell');
    const mine = c.mine == null ? null : rec(c.mine, 'cell.mine');
    const weekday = num(c.iso_weekday);
    if (weekday < 1 || weekday > 7) throw new DayOffShapeError('cell.iso_weekday');
    return {
        date: str(c.date),
        isoWeekday: weekday as DayOffCell['isoWeekday'],
        state: oneOf(c.state, CELL_STATES, 'cell.state'),
        occupants: mapOccupants(c.occupants),
        mine: mine ? { claimId: str(mine.claim_id), source: mine.source === 'manager' ? 'manager' : 'self', forced: bool(mine.forced) } : null,
        bookingsCount: num(c.bookings_count),
        canPick: bool(c.can_pick),
        canCancel: bool(c.can_cancel),
    };
}

function mapWeek(value: unknown): DayOffWeek {
    const w = rec(value, 'week');
    return {
        weekStart: str(w.week_start),
        editable: bool(w.editable),
        used: num(w.used),
        group: w.group == null ? null : mapGroup(w.group),
        days: list(w.days).map(mapCell),
    };
}

/** day_off_board */
export function mapMasterBoard(value: unknown): DayOffMasterBoard {
    const b = rec(value, 'board');
    const weeks = list(b.weeks).map(mapWeek);
    if (weeks.length !== 2) throw new DayOffShapeError('board.weeks');
    return {
        enabled: bool(b.enabled),
        mode: mode(b.mode),
        quotaPerWeek: num(b.quota_per_week),
        window: mapWindow(b.window),
        weeks: [weeks[0], weeks[1]],
    };
}

/** update_day_off_settings, the settings of day_off_team_board, or a day_off_settings row. */
export function mapSettings(value: unknown): DayOffSettings {
    const s = rec(value, 'settings');
    return {
        enabled: bool(s.enabled),
        opensAt: str(s.opens_at ?? '10:00').slice(0, 5),
        defaultMode: mode(s.default_mode),
        defaultQuota: num(s.default_quota),
    };
}

function mapTeamStaff(value: unknown): DayOffTeamStaff {
    const s = rec(value, 'staff');
    return {
        staffId: str(s.staff_id),
        name: str(s.name),
        mode: mode(s.mode),
        modeIsDefault: bool(s.mode_is_default),
        quotaPerWeek: num(s.quota_per_week),
        quotaIsDefault: bool(s.quota_is_default),
        used: num(s.used),
        hasFixedDaysOff: bool(s.has_fixed_days_off),
    };
}

function mapTeamGroup(value: unknown): DayOffTeamGroup {
    const g = rec(value, 'team group');
    return {
        ...mapGroup(g),
        staffIds: list(g.staff_ids).map(str),
        days: list(g.days).map((d) => {
            const x = rec(d, 'team group day');
            return { date: str(x.date), branchClosed: bool(x.branch_closed), conflict: bool(x.conflict), occupants: mapOccupants(x.occupants) };
        }),
    };
}

function mapConflict(value: unknown): DayOffConflict {
    const c = rec(value, 'conflict');
    return { date: str(c.date), groupKey: str(c.group_key), occupants: mapOccupants(c.occupants) };
}

/** day_off_team_board */
export function mapTeamBoard(value: unknown): DayOffTeamBoard {
    const b = rec(value, 'team board');
    return {
        enabled: bool(b.enabled),
        settings: mapSettings(b.settings),
        window: mapWindow(b.window),
        weekStart: str(b.week_start),
        frozen: bool(b.frozen),
        groups: list(b.groups).map(mapTeamGroup),
        conflicts: list(b.conflicts).map(mapConflict),
        staff: list(b.staff).map(mapTeamStaff),
    };
}

/** claim_day_off success */
export function mapClaimResult(value: unknown): DayOffClaimResult {
    const r = rec(value, 'claim');
    return {
        claimId: str(r.claim_id),
        date: str(r.day),
        repeat: bool(r.repeat),
        forced: bool(r.forced),
        frozen: bool(r.frozen),
        groupBranchIds: list(r.group_branch_ids).map(str),
    };
}

/** cancel_day_off / release_day_off success */
export function mapReleaseResult(value: unknown): { claimId: string; date: string } {
    const r = rec(value, 'release');
    return { claimId: str(r.claim_id), date: str(r.day) };
}

/** keep_day_off_over_rule success */
export function mapKeepResult(value: unknown): { claimId: string } {
    const r = rec(value, 'keep');
    return { claimId: str(r.claim_id) };
}

/** set_day_off_profile success */
export function mapProfileResult(value: unknown): { updated: number } {
    return { updated: num(rec(value, 'profile').updated) };
}

function mapLogItem(value: unknown): DayOffLogItem {
    const l = rec(value, 'log item');
    return {
        id: num(l.id),
        at: str(l.at),
        action: oneOf(l.action, LOG_ACTIONS, 'log.action'),
        staffId: strOrNull(l.staff_id),
        staffName: strOrNull(l.staff_name),
        day: strOrNull(l.day),
        actorName: strOrNull(l.actor_name),
        actorIsManager: bool(l.actor_is_manager),
        frozen: bool(l.frozen),
        forced: bool(l.forced),
    };
}

/** day_off_log_page */
export function mapLogPage(value: unknown): { items: DayOffLogItem[]; nextBefore: number | null } {
    const p = rec(value, 'log page');
    return { items: list(p.items).map(mapLogItem), nextBefore: p.next_before == null ? null : num(p.next_before) };
}

function mapBooking(value: unknown): DayOffBooking {
    const b = rec(value, 'booking');
    return { id: str(b.id), startAt: str(b.start_at), endAt: str(b.end_at), serviceName: strOrNull(b.service_name), clientName: strOrNull(b.client_name) };
}

/** create_staff_absence success: the time-off item of the existing route plus overRuleDays and the visits left there (closeWithBookings). */
export function mapAbsenceResult(value: unknown) {
    const r = rec(value, 'absence');
    return {
        id: str(r.id),
        date_from: str(r.date_from),
        date_to: str(r.date_to),
        reason: strOrNull(r.reason),
        kind: r.kind === 'day_off' ? 'day_off' as const : 'absence' as const,
        created_at: str(r.created_at),
        cancelled_at: strOrNull(r.cancelled_at),
        overRuleDays: list(r.over_rule_days).map(str),
        openBookings: typeof r.open_bookings === 'number' ? r.open_bookings : 0,
    };
}

/** The camelCase `details` of a refusal (CONTRACT §4 mapping table); undefined when the code has none. */
export function mapRefusalDetails(code: string, payload: Json): Record<string, unknown> | undefined {
    switch (code) {
        case 'DAY_OFF_MODE_FIXED': return { mode: mode(payload.mode), quota: num(payload.quota) };
        case 'DAY_OFF_FROZEN': return { freezesAt: str(payload.freezes_at) };
        case 'DAY_OFF_NOT_OPEN': return { opensAt: str(payload.opens_at) };
        case 'DAY_OFF_NOT_WORKING_DAY': return { source: str(payload.source) || 'unconfigured' };
        case 'DAY_OFF_QUOTA': return { quota: num(payload.quota), used: num(payload.used), weekStart: str(payload.week_start) };
        case 'DAY_OFF_TAKEN': return { occupants: mapOccupants(payload.occupants) };
        case 'DAY_OFF_HAS_BOOKINGS': return { bookings: list(payload.bookings).map(mapBooking) };
        case 'DAY_OFF_OVERLAP': return { days: list(payload.days).map(str) };
        case 'DAY_OFF_OCCUPIED': return {
            days: list(payload.days).map((d) => { const x = rec(d, 'occupied day'); return { date: str(x.date), occupants: mapOccupants(x.occupants) }; }),
        };
        default: return undefined;
    }
}
