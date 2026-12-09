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

/** «Выбрал: Бека (филиал 2)», «Отсутствует: Айбек», «Выходной по графику: Азамат». The absence reason is never shown. */
export function occupantLabel(occupant: DayOffOccupant, t: DayOffT, withBranch: boolean): string {
    if (occupant.kind === 'absence') return fill(t('staffDaysOff.state.absence'), { name: occupant.name });
    if (occupant.kind === 'fixed') return fill(t('staffDaysOff.state.fixed'), { name: occupant.name });
    if (withBranch && occupant.branchName) {
        return fill(t('staffDaysOff.state.pickedBranch'), { name: occupant.name, branch: occupant.branchName });
    }
    return fill(t('staffDaysOff.state.picked'), { name: occupant.name });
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

/**
 * The lines a master sees under a day (CONTRACT §3.5 states, SPEC §4.6 texts). The first line is the state;
 * occupants follow on taken, over-rule and frozen days. `group` shows branch names when the group has more
 * than one branch (SPEC acceptance 2: «Выходной: имя (филиал 2)»).
 */
export function masterCellLines(cell: DayOffCell, t: DayOffT, locale: DayOffLocale, group: DayOffGroup | null): string[] {
    const withBranch = (group?.branches.length ?? 0) > 1;
    const occupants = cell.occupants.map((occupant) => occupantLabel(occupant, t, withBranch));
    switch (cell.state) {
        case 'mine':
            return [t('staffDaysOff.state.mine'), ...(cell.mine?.source === 'manager' ? [t('staffDaysOff.state.assignedByManager')] : [])];
        case 'free':
            return [t('staffDaysOff.state.free')];
        case 'taken':
            return occupants.length ? occupants : [t('staffDaysOff.state.free')];
        case 'over_rule':
            return [t('staffDaysOff.state.overRule'), ...occupants];
        case 'has_bookings':
            return [bookingsCountText(cell.bookingsCount, t, locale)];
        case 'not_working':
            return [t('staffDaysOff.state.notWorking')];
        case 'past':
            return [t('staffDaysOff.state.past')];
        case 'not_open':
            return [t('staffDaysOff.state.notOpen'), ...occupants];
        case 'frozen':
            return occupants.length ? occupants : [t('staffDaysOff.state.working')];
        default:
            return [];
    }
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
        actor: item.actorName ?? t('manageDaysOff.system'),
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
