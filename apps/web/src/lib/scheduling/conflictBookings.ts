import type { NextResponse } from 'next/server';

import { createErrorResponse } from '@/lib/apiErrorHandler';
import { logWarn } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';

/** The longest list a refusal carries; `total` always tells the full count. */
export const CONFLICT_LIST_LIMIT = 20;

export type ConflictServiceName = { name_ru: string | null; name_ky: string | null; name_en: string | null };

/**
 * A client's booking that stopped a schedule change. `id`, `start_at` and `end_at` are the shape of
 * before the names (old app builds read only those); the names are null when they could not be read.
 */
export type ConflictBooking = {
    id: string; start_at: string; end_at: string | null;
    /** The zone of the business: the screens show the visit in it. */
    timezone: string | null;
    client_name: string | null; staff_name: string | null; services: ConflictServiceName[];
};

/** What a refusal adds to the answer: the bookings the manager may open and how many there are in all. */
export type BlockingBookings = { details?: ConflictBooking[]; total?: number };

type Blocking = { ids: string[]; total: number; known: ConflictBooking[] };

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null);

function toBooking(value: unknown): ConflictBooking | null {
    const row = record(value);
    const id = text(row?.id), start = text(row?.start_at);
    if (!row || !id || !start) return null;
    const services = (Array.isArray(row.services) ? row.services : []).flatMap((service) => {
        const names = record(service);
        return names ? [{ name_ru: text(names.name_ru), name_ky: text(names.name_ky), name_en: text(names.name_en) }] : [];
    });
    return { id, start_at: start, end_at: text(row.end_at), timezone: text(row.timezone), client_name: text(row.client_name), staff_name: text(row.staff_name), services };
}

const count = (value: unknown, atLeast: number) => Math.max(typeof value === 'number' && Number.isSafeInteger(value) ? value : 0, atLeast);

/** publish_staff_schedule and reset_staff_schedule_day answer {conflicts: [{id,start_at,end_at}], total}. */
export function blockingFromResult(result: unknown): Blocking {
    const value = record(result);
    const all = (Array.isArray(value?.conflicts) ? value.conflicts : []).map(toBooking).filter((row): row is ConflictBooking => row !== null);
    // A database before 20261231240000 answers every conflict, in no order and without `total`.
    all.sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
    const known = all.slice(0, CONFLICT_LIST_LIMIT);
    return { ids: known.map((row) => row.id), total: count(value?.total, all.length), known };
}

/** SCHEDULE_BOOKING_CONFLICT raised by the other commands: DETAIL is {"total": n, "ids": [...]}; absent on an older database. */
export function blockingFromError(error: unknown): Blocking {
    const detail = text(record(error)?.details);
    let value: Record<string, unknown> | null = null;
    try { value = detail ? record(JSON.parse(detail)) : null; } catch { /* another DETAIL: the refusal is answered without a list */ }
    const ids = (Array.isArray(value?.ids) ? value.ids : []).filter((id): id is string => typeof id === 'string').slice(0, CONFLICT_LIST_LIMIT);
    return { ids, total: count(value?.total, ids.length), known: [] };
}

/**
 * {"total": n, "ids": [...]} given as a value: transfer_staff_home answers the bookings it left outside the moved week so
 * (left_bookings, 20261231340000). Null or another value: none.
 */
export function blockingFromDetail(value: unknown): Blocking {
    const detail = record(value);
    const ids = (Array.isArray(detail?.ids) ? detail.ids : []).filter((id): id is string => typeof id === 'string').slice(0, CONFLICT_LIST_LIMIT);
    return { ids, total: count(detail?.total, ids.length), known: [] };
}

/**
 * The client, time, services and master of the blocking bookings, only those `actorId` may open
 * (schedule_conflict_bookings decides it in the database). A failed read never hides the refusal: the
 * answer then has the times it already knows, or the count alone. Nobody's name goes to the log.
 */
export async function readBlockingBookings({ actorId, bizId, blocking }: { actorId: string; bizId: string; blocking: Blocking }): Promise<BlockingBookings> {
    if (!blocking.ids.length) return blocking.total ? { total: blocking.total } : {};
    try {
        const { data, error } = await getServiceClient().rpc('schedule_conflict_bookings', { p_actor: actorId, p_biz: bizId, p_ids: blocking.ids });
        if (!error && Array.isArray(data)) {
            return { details: data.map(toBooking).filter((row): row is ConflictBooking => row !== null), total: blocking.total };
        }
        logWarn('ScheduleConflicts', 'Blocking bookings could not be read', { code: error?.code ?? null });
    } catch (error) {
        logWarn('ScheduleConflicts', 'Blocking bookings could not be read', { error: error instanceof Error ? error.name : 'unknown' });
    }
    return { ...(blocking.known.length ? { details: blocking.known } : {}), total: blocking.total };
}

/** 409 of a schedule change that clients' bookings stopped: the same code and message as before, plus the list and `total`. */
export async function bookingConflictResponse(code: string, message: string, source: Parameters<typeof readBlockingBookings>[0]): Promise<NextResponse> {
    const { details, total } = await readBlockingBookings(source);
    return createErrorResponse(code, message, details, 409, total === undefined ? undefined : { total });
}
