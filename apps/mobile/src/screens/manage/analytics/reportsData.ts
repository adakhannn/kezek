import type { Locale } from '../../../i18n/locale';
import { apiRequest } from '../../../lib/api';
import { addDaysToDate, isValidDateString } from '../opsKit/dates';

/*
 * The owner's «Отчёты» (the website's /dashboard/analytics): GET /api/dashboard/reports, computed
 * live on the server from bookings, shift lines and client cards in the business time zone
 * (docs/analytics/REPORTS.md). «Выручка» there is the Finance turnover of the same filters.
 * Sections the plan does not include come back as null and are named in `locked`.
 */

export type ReportsLock = 'money' | 'clients' | 'services' | 'staff' | 'load' | 'filters';
export const REPORT_LOCKS: readonly ReportsLock[] = ['money', 'clients', 'services', 'staff', 'load', 'filters'];

export type ReportsBookingsDay = { date: string; total: number; done: number; cancelled: number; noShow: number };

export type ReportsResponse = {
    period: { from: string; to: string; today: string; tz: string };
    filters: { branchId: string | null; staffId: string | null };
    locked: ReportsLock[];
    bookings: {
        total: number;
        done: number;
        cancelled: number;
        noShow: number;
        upcoming: number;
        notClosed: number;
        noShowRate: number | null;
        online: number;
        staffMade: number;
        byDay: ReportsBookingsDay[];
    };
    money: null | {
        turnover: number;
        visits: number;
        avgCheck: number | null;
        byDay: { date: string; turnover: number; visits: number }[];
    };
    clients: null | {
        served: number;
        new: number;
        returning: number;
        returningRate: number | null;
        lapsed: { key: string; name: string | null; lastVisit: string; visits: number }[];
    };
    services: null | { serviceId: string | null; name: string; visits: number; turnover: number }[];
    staff: null | {
        staffId: string;
        name: string;
        visits: number;
        turnover: number;
        avgCheck: number | null;
        noShow: number;
        noShowRate: number | null;
        returningRate: number | null;
    }[];
    load: null | { hourFrom: number; hourTo: number; cells: { weekday: number; hour: number; visits: number }[] };
};

// ---------------------------------------------------------------------------------------------
// Period presets
// ---------------------------------------------------------------------------------------------

export type ReportsPreset = '7' | '30' | 'month' | 'lastMonth';
export const REPORT_PRESETS: readonly ReportsPreset[] = ['7', '30', 'month', 'lastMonth'];

/**
 * The period to ask for: «30 дней» is the server's default (no from/to, so the device clock never
 * matters); the other presets are built from the business `today` the server answered with
 * (`period.today`), and wait for it ('wait') until the first answer arrives.
 */
export function presetQueryRange(preset: ReportsPreset, serverToday: string | null): { from: string; to: string } | null | 'wait' {
    if (preset === '30') return null;
    return serverToday ? presetRange(preset, serverToday) : 'wait';
}

/** The inclusive `from`..`to` of a preset for a business `today` (YYYY-MM-DD). */
export function presetRange(preset: ReportsPreset, today: string): { from: string; to: string } {
    if (preset === '7') return { from: addDaysToDate(today, -6), to: today };
    if (preset === '30') return { from: addDaysToDate(today, -29), to: today };
    const monthStart = `${today.slice(0, 7)}-01`;
    // This month runs to today: the report does not show days that have not happened yet.
    if (preset === 'month') return { from: monthStart, to: today };
    const lastMonthEnd = addDaysToDate(monthStart, -1);
    return { from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd };
}

// ---------------------------------------------------------------------------------------------
// Runtime guard
// ---------------------------------------------------------------------------------------------

export class ReportsShapeError extends Error {
    constructor(field: string) {
        super(`Reports response has an unexpected shape: ${field}`);
    }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function reader(path: string) {
    const fail = (field: string): never => { throw new ReportsShapeError(`${path}.${field}`); };
    return {
        num: (source: Record<string, unknown>, field: string): number => {
            const value = source[field];
            return typeof value === 'number' && Number.isFinite(value) ? value : fail(field);
        },
        numOrNull: (source: Record<string, unknown>, field: string): number | null => {
            const value = source[field];
            if (value === null || value === undefined) return null;
            return typeof value === 'number' && Number.isFinite(value) ? value : fail(field);
        },
        str: (source: Record<string, unknown>, field: string): string => {
            const value = source[field];
            return typeof value === 'string' ? value : fail(field);
        },
        date: (source: Record<string, unknown>, field: string): string => {
            const value = source[field];
            return typeof value === 'string' && isValidDateString(value.slice(0, 10)) ? value : fail(field);
        },
        list: (source: Record<string, unknown>, field: string): Record<string, unknown>[] => {
            const value = source[field];
            if (!Array.isArray(value)) return fail(field);
            return value.map((item) => (isObject(item) ? item : fail(field)));
        },
        obj: (source: Record<string, unknown>, field: string): Record<string, unknown> => {
            const value = source[field];
            return isObject(value) ? value : fail(field);
        },
    };
}

const strOrNull = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** A section: null when locked (null or absent), otherwise parsed. */
function section<T>(source: Record<string, unknown>, field: string, parse: (value: Record<string, unknown>) => T): T | null {
    const value = source[field];
    if (value === null || value === undefined) return null;
    if (!isObject(value)) throw new ReportsShapeError(field);
    return parse(value);
}

/** An array section: null when locked, otherwise its rows. */
function listSection<T>(source: Record<string, unknown>, field: string, parse: (row: Record<string, unknown>) => T): T[] | null {
    const value = source[field];
    if (value === null || value === undefined) return null;
    if (!Array.isArray(value)) throw new ReportsShapeError(field);
    return value.map((row) => {
        if (!isObject(row)) throw new ReportsShapeError(field);
        return parse(row);
    });
}

/**
 * The response checked field by field: a server that answers something else is an error with a
 * retry, never a screen of zeros. Unknown `locked` names (a newer server) are dropped.
 */
export function parseReports(value: unknown): ReportsResponse {
    if (!isObject(value)) throw new ReportsShapeError('data');
    const r = reader('data');
    const period = r.obj(value, 'period');
    const bookings = r.obj(value, 'bookings');
    const filters = isObject(value.filters) ? value.filters : {};
    const locked = Array.isArray(value.locked) ? value.locked : [];
    const b = reader('bookings');
    return {
        period: { from: r.date(period, 'from'), to: r.date(period, 'to'), today: r.date(period, 'today'), tz: r.str(period, 'tz') },
        filters: { branchId: strOrNull(filters.branchId), staffId: strOrNull(filters.staffId) },
        locked: locked.filter((name): name is ReportsLock => REPORT_LOCKS.includes(name as ReportsLock)),
        bookings: {
            total: b.num(bookings, 'total'),
            done: b.num(bookings, 'done'),
            cancelled: b.num(bookings, 'cancelled'),
            noShow: b.num(bookings, 'noShow'),
            upcoming: b.num(bookings, 'upcoming'),
            notClosed: b.num(bookings, 'notClosed'),
            noShowRate: b.numOrNull(bookings, 'noShowRate'),
            online: b.num(bookings, 'online'),
            staffMade: b.num(bookings, 'staffMade'),
            byDay: b.list(bookings, 'byDay').map((day) => ({
                date: b.date(day, 'date'), total: b.num(day, 'total'), done: b.num(day, 'done'), cancelled: b.num(day, 'cancelled'), noShow: b.num(day, 'noShow'),
            })),
        },
        money: section(value, 'money', (money) => {
            const m = reader('money');
            return {
                turnover: m.num(money, 'turnover'),
                visits: m.num(money, 'visits'),
                avgCheck: m.numOrNull(money, 'avgCheck'),
                byDay: m.list(money, 'byDay').map((day) => ({ date: m.date(day, 'date'), turnover: m.num(day, 'turnover'), visits: m.num(day, 'visits') })),
            };
        }),
        clients: section(value, 'clients', (clients) => {
            const c = reader('clients');
            return {
                served: c.num(clients, 'served'),
                new: c.num(clients, 'new'),
                returning: c.num(clients, 'returning'),
                returningRate: c.numOrNull(clients, 'returningRate'),
                lapsed: c.list(clients, 'lapsed').map((row) => ({
                    key: c.str(row, 'key'), name: strOrNull(row.name), lastVisit: c.date(row, 'lastVisit'), visits: c.num(row, 'visits'),
                })),
            };
        }),
        services: listSection(value, 'services', (row) => {
            const s = reader('services');
            return { serviceId: strOrNull(row.serviceId), name: s.str(row, 'name'), visits: s.num(row, 'visits'), turnover: s.num(row, 'turnover') };
        }),
        staff: listSection(value, 'staff', (row) => {
            const s = reader('staff');
            return {
                staffId: s.str(row, 'staffId'),
                name: s.str(row, 'name'),
                visits: s.num(row, 'visits'),
                turnover: s.num(row, 'turnover'),
                avgCheck: s.numOrNull(row, 'avgCheck'),
                noShow: s.num(row, 'noShow'),
                noShowRate: s.numOrNull(row, 'noShowRate'),
                returningRate: s.numOrNull(row, 'returningRate'),
            };
        }),
        load: section(value, 'load', (load) => {
            const l = reader('load');
            return {
                hourFrom: l.num(load, 'hourFrom'),
                hourTo: l.num(load, 'hourTo'),
                cells: l.list(load, 'cells').map((cell) => ({ weekday: l.num(cell, 'weekday'), hour: l.num(cell, 'hour'), visits: l.num(cell, 'visits') })),
            };
        }),
    };
}

// ---------------------------------------------------------------------------------------------
// Shaping for the screen
// ---------------------------------------------------------------------------------------------

/** Nothing happened in the period: no bookings and no visits on shift lines (walk-ins count). */
export function isEmptyReport(report: ReportsResponse): boolean {
    return report.bookings.total === 0 && (report.money?.visits ?? 0) === 0;
}

/** Bookings whose source is unknown (rows made before the source was recorded). */
export function unknownSourceCount(bookings: ReportsResponse['bookings']): number {
    return Math.max(0, bookings.total - bookings.online - bookings.staffMade);
}

export type LoadGridCell = { hour: number; visits: number; share: number };
export type LoadGrid = { hours: number[]; rows: { weekday: number; cells: LoadGridCell[] }[]; max: number };

/**
 * The weekday × hour grid of the load (Mon..Sun rows, `hourFrom`..`hourTo` columns). A cell's
 * `share` is its visits over the busiest cell (0..1): the busiest hour of the week is full, an
 * hour without visits is 0, and a grid without visits is all zeros.
 */
export function loadGrid(load: NonNullable<ReportsResponse['load']>): LoadGrid {
    const from = Math.max(0, Math.min(23, Math.floor(load.hourFrom)));
    const to = Math.max(from, Math.min(23, Math.floor(load.hourTo)));
    const hours = Array.from({ length: to - from + 1 }, (_, index) => from + index);
    const visits = new Map<string, number>();
    for (const cell of load.cells) {
        const key = `${cell.weekday}:${cell.hour}`;
        visits.set(key, (visits.get(key) ?? 0) + Math.max(0, cell.visits));
    }
    let max = 0;
    for (const hour of hours) {
        for (let weekday = 1; weekday <= 7; weekday += 1) max = Math.max(max, visits.get(`${weekday}:${hour}`) ?? 0);
    }
    const rows = Array.from({ length: 7 }, (_, index) => {
        const weekday = index + 1;
        return {
            weekday,
            cells: hours.map((hour) => {
                const count = visits.get(`${weekday}:${hour}`) ?? 0;
                return { hour, visits: count, share: max > 0 ? count / max : 0 };
            }),
        };
    });
    return { hours, rows, max };
}

/** «26.11» for a `YYYY-MM-DD` day of a chart. */
export function chartDay(date: string): string {
    return `${date.slice(8, 10)}.${date.slice(5, 7)}`;
}

// ---------------------------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------------------------

/** `range` null: the server's default period (the last 30 days up to the business's today). */
export type ReportsQuery = { range: { from: string; to: string } | null; branchId: string | null; staffId: string | null; locale: Locale };

export function reportsPath(query: ReportsQuery): string {
    const params = query.range ? [`from=${query.range.from}`, `to=${query.range.to}`] : [];
    if (query.branchId) params.push(`branchId=${encodeURIComponent(query.branchId)}`);
    if (query.staffId) params.push(`staffId=${encodeURIComponent(query.staffId)}`);
    params.push(`locale=${query.locale}`);
    return `/api/dashboard/reports?${params.join('&')}`;
}

type Envelope<T> = { ok?: boolean; data?: T; message?: string; error?: string };

export async function fetchReports(query: ReportsQuery): Promise<ReportsResponse> {
    const response = await apiRequest<Envelope<unknown>>(reportsPath(query));
    if (!response?.ok) throw new Error(response?.message || response?.error || 'Reports request failed');
    return parseReports(response.data);
}
