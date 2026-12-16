import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { formatInTimeZone } from 'date-fns-tz';
import type { NextResponse } from 'next/server';

import { DayOffShapeError, mapRefusalDetails } from './dayOffMappers';

import { serverDayOffRu } from '@/app/_components/i18n/dictionaries/serverDayOff.ru';
import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { createErrorResponse } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { blockingFromError, bookingConflictResponse } from '@/lib/scheduling/conflictBookings';
import { isConflictSqlState } from '@/lib/sqlConflict';

/**
 * Staff day-off picks over their service-only SQL commands (migrations 20261224090000/090100, day-off
 * CONTRACT §3-§4). The actor always comes from the verified session of the HTTP boundary; SQL checks the
 * business, the master and the role again and takes the locks. Expected refusals come back as data
 * ({ok:false, error:'DAY_OFF_…', …payload}) and are answered by the mapping table of CONTRACT §4; only
 * invalid input, forbidden and not found raise. Raw database text never leaves. Messages are Russian;
 * serverMessages.ts answers them in the language of the request (server.dayOff.* dictionaries).
 */

/** The rpc and table ports of the service client (tests pass a fake). */
export type DayOffDb = {
    rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string; code?: string; details?: unknown } | null }>;
    from(table: string): unknown;
};

type Failure = readonly [error: string, message: string, status: number];

const m = serverDayOffRu;
const FAILED: Failure = ['internal', m['server.dayOff.failed'], 500];
const BUSY: Failure = ['day_off_busy', m['server.dayOff.busy'], 503];

/** Raised codes (22023 / 42501 / P0002). */
const RAISED: Readonly<Record<string, Failure>> = {
    DAY_OFF_INVALID: ['validation', m['server.dayOff.invalid'], 400],
    DAY_OFF_FORBIDDEN: ['forbidden', m['server.dayOff.forbidden'], 403],
    DAY_OFF_NOT_FOUND: ['not_found', m['server.dayOff.notFound'], 404],
};

/** Refusals returned as data; the message of a few is filled from the payload below. */
const REFUSALS: Readonly<Record<string, Failure>> = {
    DAY_OFF_DISABLED: ['day_off_disabled', m['server.dayOff.disabled'], 403],
    DAY_OFF_NOT_FOUND: ['not_found', m['server.dayOff.notFound'], 404],
    DAY_OFF_MODE_FIXED: ['day_off_mode_fixed', m['server.dayOff.modeFixed'], 403],
    DAY_OFF_PAST: ['day_off_past', m['server.dayOff.past'], 409],
    DAY_OFF_FROZEN: ['day_off_frozen', m['server.dayOff.frozen'], 409],
    DAY_OFF_NOT_OPEN: ['day_off_not_open', m['server.dayOff.notOpen'], 409],
    DAY_OFF_NOT_WORKING_DAY: ['day_off_not_working_day', m['server.dayOff.notWorkingDay'], 409],
    DAY_OFF_QUOTA: ['day_off_quota', m['server.dayOff.quota.many'], 409],
    DAY_OFF_TAKEN: ['day_off_taken', m['server.dayOff.taken'], 409],
    DAY_OFF_HAS_BOOKINGS: ['day_off_has_bookings', m['server.dayOff.hasBookings'], 409],
    DAY_OFF_STALE: ['day_off_stale', m['server.dayOff.stale'], 409],
    DAY_OFF_OVERLAP: ['day_off_overlap', m['server.dayOff.overlap'], 409],
    DAY_OFF_OCCUPIED: ['day_off_occupied', m['server.dayOff.occupied'], 409],
};

/** The existing absence message for a booking conflict (time-off POST through create_staff_absence). */
export const ABSENCE_BOOKING_CONFLICT_MESSAGE = serverStaffRu['server.staff.timeOffBookingConflict'];

export type DayOffResult<T> = { ok: true; data: T } | { ok: false; response: NextResponse };

export type DayOffCallContext = {
    scope: string;
    /** The business time zone, read only when a message needs a local time (DAY_OFF_NOT_OPEN). */
    timeZone: () => Promise<string>;
    /** Calls the RPC once more when it answers DAY_OFF_STALE (claims, CONTRACT §4 «Server retry»). */
    retryStale?: boolean;
    /** create_staff_absence: SCHEDULE_BOOKING_CONFLICT (with the bookings this manager may open) / SCHEDULE_ABSENCE_OVERLAP keep their old answers. */
    absence?: { actorId: string; bizId: string };
};

function respond([code, message, status]: Failure, details?: unknown): NextResponse {
    return createErrorResponse(code, message, details, status);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Russian plural form of n: one (1, 21), few (2-4, 22), many (0, 5-20, 25). */
export function ruPluralForm(n: number): 'one' | 'few' | 'many' {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return 'one';
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'few';
    return 'many';
}

/** A calendar day as dd.MM.yyyy: the same in ru and ky, readable in en (messages are matched as patterns). */
export function numericDay(day: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
    return match ? `${match[3]}.${match[2]}.${match[1]}` : day;
}

async function refusalMessage(code: string, failure: Failure, payload: Record<string, unknown>, context: DayOffCallContext): Promise<string> {
    switch (code) {
        case 'DAY_OFF_NOT_OPEN': {
            const opensAt = typeof payload.opens_at === 'string' ? new Date(payload.opens_at) : null;
            if (!opensAt || Number.isNaN(opensAt.getTime())) return failure[1];
            const zone = resolveBusinessTimeZone(await context.timeZone());
            return m['server.dayOff.notOpen']
                .replace('{date}', formatInTimeZone(opensAt, zone, 'dd.MM.yyyy'))
                .replace('{time}', formatInTimeZone(opensAt, zone, 'HH:mm'));
        }
        case 'DAY_OFF_QUOTA': {
            const quota = Number(payload.quota) || 0;
            return m[`server.dayOff.quota.${ruPluralForm(quota)}`].replace('{quota}', String(quota));
        }
        case 'DAY_OFF_TAKEN': {
            const first = Array.isArray(payload.occupants) && isRecord(payload.occupants[0]) ? payload.occupants[0] : null;
            const name = first && typeof first.name === 'string' && first.name.trim() ? first.name.trim() : null;
            return name ? m['server.dayOff.taken'].replace('{name}', name) : failure[1];
        }
        case 'DAY_OFF_OVERLAP': {
            const days = Array.isArray(payload.days) ? payload.days.filter((d): d is string => typeof d === 'string') : [];
            return days.length ? m['server.dayOff.overlap'].replace('{dates}', days.map(numericDay).join(', ')) : failure[1];
        }
        default:
            return failure[1];
    }
}

/** The public answer of a raised SQL error; unknown failures are logged (Sentry) without data. */
export async function dayOffRaisedResponse(error: { message: string; code?: string; details?: unknown }, context: Pick<DayOffCallContext, 'scope' | 'absence'>): Promise<NextResponse> {
    const raised = RAISED[error.message];
    if (raised) return respond(raised);
    // Lock timeout or serialization: nothing committed; the same request may be retried.
    if (error.code === '55P03' || isConflictSqlState(error.code)) return respond(BUSY);
    if (context.absence && error.message.includes('SCHEDULE_BOOKING_CONFLICT')) {
        return bookingConflictResponse('conflict', ABSENCE_BOOKING_CONFLICT_MESSAGE, { ...context.absence, blocking: blockingFromError(error) });
    }
    if (context.absence && error.message.includes('SCHEDULE_ABSENCE_OVERLAP')) {
        return createErrorResponse('conflict', serverStaffRu['server.staff.timeOffOverlap'], undefined, 409);
    }
    logError(context.scope, 'Day-off command failed', { sqlState: error.code ?? null });
    return respond(FAILED);
}

/** The public answer of a refusal returned as data. */
export async function dayOffRefusalResponse(payload: Record<string, unknown>, context: DayOffCallContext): Promise<NextResponse> {
    const code = typeof payload.error === 'string' ? payload.error : '';
    const failure = REFUSALS[code];
    if (!failure) {
        logError(context.scope, 'Day-off command returned an unknown refusal', { code: code.slice(0, 40) });
        return respond(FAILED);
    }
    const message = await refusalMessage(code, failure, payload, context);
    let details: Record<string, unknown> | undefined;
    try {
        details = mapRefusalDetails(code, payload);
    } catch (error) {
        logError(context.scope, 'Day-off refusal had an unexpected payload', { code, error: error instanceof Error ? error.name : 'unknown' });
        details = undefined;
    }
    return createErrorResponse(failure[0], message, details, failure[2]);
}

async function rpcOnce(db: DayOffDb, name: string, args: Record<string, unknown>, scope: string) {
    try {
        return await db.rpc(name, args);
    } catch (error) {
        logError(scope, 'Day-off command could not be sent', { rpc: name, error: error instanceof Error ? error.name : 'unknown' });
        return null;
    }
}

/**
 * Runs a day-off RPC and maps its answer: data (refusals mapped), or the public error response. With
 * retryStale, a DAY_OFF_STALE refusal is retried once in a new transaction (a new RPC call); a second
 * one is 409 day_off_stale. `map` turns the snake_case success into the HTTP shape.
 */
export async function callDayOff<T>(
    db: DayOffDb,
    name: string,
    args: Record<string, unknown>,
    context: DayOffCallContext,
    map: (value: unknown) => T,
): Promise<DayOffResult<T>> {
    let attempt = 0;
    for (;;) {
        attempt += 1;
        const result = await rpcOnce(db, name, args, context.scope);
        if (!result) return { ok: false, response: respond(BUSY) };
        if (result.error) return { ok: false, response: await dayOffRaisedResponse(result.error, context) };
        const data = result.data;
        if (isRecord(data) && data.ok === false) {
            if (data.error === 'DAY_OFF_STALE' && context.retryStale && attempt === 1) continue;
            return { ok: false, response: await dayOffRefusalResponse(data, context) };
        }
        try {
            return { ok: true, data: map(data) };
        } catch (error) {
            logError(context.scope, 'Day-off command returned an unexpected result', {
                rpc: name, error: error instanceof DayOffShapeError ? error.message : 'unknown',
            });
            return { ok: false, response: respond(FAILED) };
        }
    }
}

type TableQuery = {
    select(columns: string): TableQuery;
    eq(column: string, value: unknown): TableQuery;
    maybeSingle(): PromiseLike<{ data: unknown; error: unknown }>;
};

function table(db: DayOffDb, name: string): TableQuery {
    return db.from(name) as TableQuery;
}

/** The business's day_off_settings row (null = never saved), or 'error'. */
export async function readDayOffSettingsRow(db: DayOffDb, bizId: string): Promise<Record<string, unknown> | null | 'error'> {
    const { data, error } = await table(db, 'day_off_settings').select('enabled,opens_at,default_mode,default_quota').eq('biz_id', bizId).maybeSingle();
    if (error) return 'error';
    return isRecord(data) ? data : null;
}

/** businesses.tz (Asia/Bishkek when empty or unreadable: the window in SQL uses the same default). */
export async function readBusinessTimeZone(db: DayOffDb, bizId: string): Promise<string> {
    try {
        const { data, error } = await table(db, 'businesses').select('tz').eq('id', bizId).maybeSingle();
        if (error || !isRecord(data)) return resolveBusinessTimeZone(null);
        return resolveBusinessTimeZone(typeof data.tz === 'string' ? data.tz : null);
    } catch {
        return resolveBusinessTimeZone(null);
    }
}

function addDays(day: string, days: number): string {
    const date = new Date(`${day}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

/** ISO weeks around the business-local today: W-1, W and W+1 (Mondays). */
export function businessWeeks(timeZone: string, now: Date = new Date()): { previous: string; current: string; next: string } {
    const today = formatInTimeZone(now, timeZone, 'yyyy-MM-dd');
    const isoWeekday = Number(formatInTimeZone(now, timeZone, 'i'));
    const current = addDays(today, 1 - isoWeekday);
    return { previous: addDays(current, -7), current, next: addDays(current, 7) };
}

/** A YYYY-MM-DD that is a real Monday. */
export function isMonday(day: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
    const date = new Date(`${day}T12:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day && date.getUTCDay() === 1;
}
