import type {
    DayOffBooking,
    DayOffCell,
    DayOffCellState,
    DayOffGroup,
    DayOffLogItem,
    DayOffOccupant,
} from '@shared-client/dayOff';

import { bookingCountForm } from '@/lib/bookingCountForm';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

/**
 * Client-side view logic of the staff day-off picks (day-off CONTRACT §3.5, §4, §7): the label and tone of
 * a board cell, occupant lines, the fetch wrapper that tells "hide the feature" (503 env flag, 403 business
 * setting) apart from a real refusal, and the log lines. Pure: no React, no server imports.
 */

export type DayOffT = (key: string, fallback?: string) => string;
export type DayOffLocale = 'ru' | 'ky' | 'en';

export type DayOffApiResult<T> =
    | { ok: true; status: number; data: T }
    | { ok: false; status: number; error: string; message: string; details?: Record<string, unknown> };

/** Fetches a day-off route and returns its { ok, data } / { ok:false, error, message, details } answer. */
export async function dayOffFetch<T>(input: string, init?: RequestInit): Promise<DayOffApiResult<T>> {
    let response: Response;
    try {
        response = await fetch(input, { cache: 'no-store', ...init });
    } catch {
        return { ok: false, status: 0, error: 'network', message: '' };
    }
    let payload: { ok?: boolean; data?: T; error?: string; message?: string; details?: Record<string, unknown> } | null = null;
    try {
        payload = await response.json();
    } catch {
        payload = null;
    }
    if (response.ok && payload?.ok === true) return { ok: true, status: response.status, data: payload.data as T };
    return {
        ok: false,
        status: response.status,
        error: typeof payload?.error === 'string' ? payload.error : 'internal',
        message: typeof payload?.message === 'string' ? payload.message : '',
        details: payload?.details,
    };
}

/** JSON request init for a write. */
export function jsonInit(method: 'POST' | 'PUT', body: unknown, headers: Record<string, string> = {}): RequestInit {
    return { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) };
}

/**
 * The feature is not there for this screen: the deployment flag is off (503 service_unavailable) or the
 * business has it switched off (403 day_off_disabled). The entry points hide; nothing alarming is shown.
 */
export function isDayOffHidden(result: { ok: boolean; status: number; error?: string }): boolean {
    if (result.ok) return false;
    return (result.status === 503 && result.error === 'service_unavailable') || (result.status === 403 && result.error === 'day_off_disabled');
}

function fill(text: string, values: Record<string, string | number>): string {
    return Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), text);
}

/**
 * Who takes a day, as a colleague sees it (SPEC §4.6, same as the app's occupantText): «Выбрал: Бека (филиал
 * 2)», «Выходной: Айбек» (set by a manager), «Отсутствует: Айбек» (never the reason), «Выходной по графику:
 * Азамат». The branch is named only when the group has several.
 */
export function occupantLabel(occupant: DayOffOccupant, t: DayOffT, withBranch: boolean): string {
    const name = occupant.name;
    const branch = withBranch && occupant.branchName ? occupant.branchName : null;
    switch (occupant.kind) {
        case 'absence':
            return fill(t('staffDaysOff.state.absence'), { name });
        case 'fixed':
            return fill(t('staffDaysOff.state.fixed'), { name });
        case 'assigned':
            return branch ? fill(t('staffDaysOff.state.assignedBranch'), { name, branch }) : fill(t('staffDaysOff.state.assigned'), { name });
        default:
            return branch ? fill(t('staffDaysOff.state.pickedBranch'), { name, branch }) : fill(t('staffDaysOff.state.picked'), { name });
    }
}

export type CellTone = 'mine' | 'free' | 'taken' | 'warning' | 'muted';

export const CELL_TONE: Record<DayOffCellState, CellTone> = {
    mine: 'mine',
    free: 'free',
    taken: 'taken',
    over_rule: 'warning',
    has_bookings: 'warning',
    not_working: 'muted',
    frozen: 'muted',
    not_open: 'muted',
    past: 'muted',
};

const STATE_LABEL: Record<DayOffCellState, string> = {
    mine: 'staffDaysOff.state.mine',
    free: 'staffDaysOff.state.free',
    taken: 'staffDaysOff.error.taken',
    over_rule: 'staffDaysOff.state.overRule',
    not_working: 'staffDaysOff.state.notWorking',
    frozen: 'staffDaysOff.state.frozen',
    not_open: 'staffDaysOff.state.notOpen',
    past: 'staffDaysOff.state.past',
    has_bookings: 'staffDaysOff.state.hasBookings',
};

/**
 * The lines a master sees under a day (CONTRACT §3.5 states, SPEC §4.6 texts; the same lines as the app's
 * cellView): the state, the booking count, then who takes the day. A taken day names its occupants instead
 * of a bare «Этот день уже занят»; the master's own card (`selfId`) is never listed as an occupant.
 */
export function masterCellLines(cell: DayOffCell, t: DayOffT, locale: DayOffLocale, group: DayOffGroup | null, selfId: string | null = null): string[] {
    const withBranch = (group?.branches.length ?? 0) > 1;
    const others = cell.occupants.filter((occupant) => occupant.staffId !== selfId).map((occupant) => occupantLabel(occupant, t, withBranch));
    const lines: string[] = [];
    if (cell.state === 'mine') {
        lines.push(t(STATE_LABEL.mine));
        if (cell.mine?.source === 'manager') lines.push(t('staffDaysOff.state.assignedByManager'));
        return lines;
    }
    if (!(cell.state === 'taken' && others.length > 0)) lines.push(t(STATE_LABEL[cell.state] ?? STATE_LABEL.not_working));
    if (cell.state === 'has_bookings' && cell.bookingsCount > 0) lines.push(bookingsCountText(cell.bookingsCount, t, locale));
    return [...lines, ...others];
}

/** «На этот день 2 записи». */
export function bookingsCountText(count: number, t: DayOffT, locale: DayOffLocale): string {
    return fill(t(`staffDaysOff.bookings.${bookingCountForm(count, locale)}`), { count });
}

/** «пт, 18 декабря» for a YYYY-MM-DD day (Kyrgyz through formatKyDate). */
export function dayLabel(ymd: string, locale: DayOffLocale): string {
    return formatLocalizedDate(new Date(`${ymd}T12:00:00Z`), locale, { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' }, 'en-GB');
}

/** «18 декабря». */
export function dayMonthLabel(ymd: string, locale: DayOffLocale): string {
    return formatLocalizedDate(new Date(`${ymd}T12:00:00Z`), locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }, 'en-GB');
}

/** Short weekday «пн». */
export function weekdayLabel(ymd: string, locale: DayOffLocale): string {
    return formatLocalizedDate(new Date(`${ymd}T12:00:00Z`), locale, { weekday: 'short', timeZone: 'UTC' }, 'en-GB');
}

/** HH:mm of an instant in the business zone. */
export function timeLabel(iso: string, timeZone: string): string {
    const parts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).formatToParts(new Date(iso));
    const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
    return `${value('hour')}:${value('minute')}`;
}

/** YYYY-MM-DD of an instant in the business zone. */
export function localDay(iso: string, timeZone: string): string {
    const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).formatToParts(new Date(iso));
    const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    return `${value('year')}-${value('month')}-${value('day')}`;
}

/** «Выбор откроется пн, 15 декабря в 10:00». */
export function opensAtText(opensAt: string, timeZone: string, t: DayOffT, locale: DayOffLocale): string {
    return fill(t('staffDaysOff.opensAt'), { date: dayLabel(localDay(opensAt, timeZone), locale), time: timeLabel(opensAt, timeZone) });
}

/** «10:00–11:00 · Стрижка · Айбек» (the client only when the API gave it). */
export function bookingLine(booking: DayOffBooking, timeZone: string): string {
    return [
        `${timeLabel(booking.startAt, timeZone)}–${timeLabel(booking.endAt, timeZone)}`,
        booking.serviceName,
        booking.clientName,
    ].filter(Boolean).join(' · ');
}

/** «Филиал 1 и Филиал 2», «A, B и C». */
export function joinNames(names: string[], t: DayOffT): string {
    if (names.length <= 1) return names[0] ?? '';
    return `${names.slice(0, -1).join(', ')} ${t('manageDaysOff.and')} ${names[names.length - 1]}`;
}

/** «Филиалы 1 и 2 — общий выходной (через Айбека)» split into the title and the «через» part. */
export function groupTitle(group: DayOffGroup, t: DayOffT): { title: string; via: string | null } {
    const names = group.branches.map((branch) => branch.name);
    const title = names.length > 1
        ? fill(t('manageDaysOff.groupTitle'), { branches: joinNames(names, t) })
        : fill(t('manageDaysOff.groupTitleSingle'), { branch: names[0] ?? '' });
    const via = names.length > 1 && group.via.length
        ? fill(t('manageDaysOff.groupVia'), { names: joinNames(group.via.map((person) => person.name), t) })
        : null;
    return { title, via };
}

type Refusal = { error: string; message: string; details?: Record<string, unknown> };

/**
 * The text of a refused day-off write, by the `error` code (CONTRACT §4; never by `message`), the same as
 * the app's dayOffErrorText. An unknown refusal falls back to the server's localized text, then a generic one.
 */
export function dayOffErrorText(refusal: Refusal, t: DayOffT, locale: DayOffLocale, timeZone: string): string {
    const details = refusal.details ?? {};
    const num = (value: unknown) => (typeof value === 'number' ? value : Number(value) || 0);
    switch (refusal.error) {
        case 'day_off_mode_fixed': return t('staffDaysOff.error.modeFixed');
        case 'day_off_past': return t('staffDaysOff.error.past');
        case 'day_off_frozen': return t('staffDaysOff.error.frozen');
        case 'day_off_not_open': {
            if (typeof details.opensAt !== 'string') return t('staffDaysOff.state.notOpen');
            return fill(t('staffDaysOff.error.notOpen'), { date: dayLabel(localDay(details.opensAt, timeZone), locale), time: timeLabel(details.opensAt, timeZone) });
        }
        case 'day_off_not_working_day': return t('staffDaysOff.error.notWorkingDay');
        case 'day_off_quota': return fill(t('staffDaysOff.error.quota'), { used: num(details.used), quota: num(details.quota) });
        case 'day_off_taken': return t('staffDaysOff.error.taken');
        case 'day_off_stale': return t('staffDaysOff.error.stale');
        case 'day_off_busy': return t('staffDaysOff.error.busy');
        case 'not_found': return t('staffDaysOff.error.notFound');
        case 'day_off_disabled': return t('staffDaysOff.error.disabled');
        default: return refusal.message || t('staffDaysOff.error.failed');
    }
}

/** The manager's text for a refused write (the app's manageDayOffErrorText): bookings are listed, the rest is shared. */
export function manageDayOffErrorText(refusal: Refusal, t: DayOffT, locale: DayOffLocale, timeZone: string): string {
    if (refusal.error === 'forbidden') return t('manageDaysOff.forbidden');
    if (refusal.error === 'day_off_not_working_day') return t('manageDaysOff.notWorkingDay');
    if (refusal.error === 'day_off_has_bookings') {
        const bookings = (Array.isArray(refusal.details?.bookings) ? refusal.details.bookings : []) as DayOffBooking[];
        return fill(t('manageDaysOff.hasBookings'), { list: bookings.slice(0, 3).map((booking) => bookingLine(booking, timeZone)).join('; ') });
    }
    return dayOffErrorText(refusal, t, locale, timeZone);
}

const LOG_KEYS: Record<DayOffLogItem['action'], string> = {
    picked: 'manageDaysOff.log.picked',
    assigned: 'manageDaysOff.log.assigned',
    cancelled: 'manageDaysOff.log.cancelled',
    released: 'manageDaysOff.log.released',
    auto_released: 'manageDaysOff.log.autoReleased',
    kept_over_rule: 'manageDaysOff.log.keptOverRule',
    absence_over_rule: 'manageDaysOff.log.absenceOverRule',
    mode_changed: 'manageDaysOff.log.modeChanged',
    quota_changed: 'manageDaysOff.log.quotaChanged',
    settings_changed: 'manageDaysOff.log.settingsChanged',
};

/** One log line: «Айбек выбрал(а) чт, 18 декабря». */
export function logLine(item: DayOffLogItem, t: DayOffT, locale: DayOffLocale): string {
    return fill(t(LOG_KEYS[item.action] ?? 'manageDaysOff.log.settingsChanged'), {
        actor: item.actorName ?? t('manageDaysOff.log.system'),
        staff: item.staffName ?? '',
        date: item.day ? dayLabel(item.day, locale) : '',
    }).replace(/\s{2,}/g, ' ').trim();
}

/** The seven days of a week starting on a Monday. */
export function weekDays(weekStart: string): string[] {
    const start = Date.parse(`${weekStart}T12:00:00Z`);
    return Array.from({ length: 7 }, (_, i) => new Date(start + i * 86400000).toISOString().slice(0, 10));
}

/** A Monday moved by whole weeks. */
export function shiftWeek(weekStart: string, weeks: number): string {
    return new Date(Date.parse(`${weekStart}T12:00:00Z`) + weeks * 7 * 86400000).toISOString().slice(0, 10);
}

export { fill as fillDayOffText };
