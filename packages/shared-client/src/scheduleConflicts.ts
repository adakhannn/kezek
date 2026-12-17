import { getServiceName } from './i18n';

/** A client's booking that stopped a schedule change, as the 409 of the schedule commands lists it. */
export type ScheduleConflictBooking = {
    id: string;
    start_at: string;
    /** The zone of the business; null in an answer without names (the screen then uses its own). */
    timezone: string | null;
    client_name: string | null;
    staff_name: string | null;
    services: { name_ru: string | null; name_ky: string | null; name_en: string | null }[];
};

/** `total` counts every booking in the way; `bookings` are the first of them that this person may open. */
export type ScheduleConflicts = { bookings: ScheduleConflictBooking[]; total: number };

export const NO_SCHEDULE_CONFLICTS: ScheduleConflicts = { bookings: [], total: 0 };

const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null);
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

function readBooking(value: unknown): ScheduleConflictBooking | null {
    const row = record(value);
    const id = text(row?.id);
    const start = text(row?.start_at);
    if (!row || !id || !start || Number.isNaN(Date.parse(start))) return null;
    const services = (Array.isArray(row.services) ? row.services : []).flatMap((service) => {
        const names = record(service);
        return names ? [{ name_ru: text(names.name_ru), name_ky: text(names.name_ky), name_en: text(names.name_en) }] : [];
    });
    return { id, start_at: start, timezone: text(row.timezone), client_name: text(row.client_name), staff_name: text(row.staff_name), services };
}

const readTotal = (value: unknown, atLeast: number) => Math.max(typeof value === 'number' && Number.isSafeInteger(value) ? value : 0, atLeast);

/**
 * The bookings of a refused absence, week, day, branch hours or transfer: the JSON body {details: [...], total}.
 * A server without the names answers {id, start_at} (or nothing but the message): those are read as they are.
 */
export function readScheduleConflicts(body: unknown): ScheduleConflicts {
    const answer = record(body);
    const rows = Array.isArray(answer?.details) ? answer.details : [];
    const bookings = rows.map(readBooking).filter((row): row is ScheduleConflictBooking => row !== null);
    return { bookings, total: readTotal(answer?.total, bookings.length) };
}

/**
 * «Нужно решить»: a live booking on a day its master does not work, left there by «Закрыть и решить позже»
 * (docs/EXPLICIT_STAFF_SCHEDULES.md). It leaves the list when it is moved, cancelled, over, or the day is open again.
 */
export type BookingToDecide = ScheduleConflictBooking & {
    end_at: string | null;
    staff_id: string | null;
    branch_name: string | null;
    /** A ticket of the walk-in queue: settled on the queue screen, it has no time to move. */
    queue: boolean;
    can_move: boolean;
};

/** `total` counts them all; `bookings` are the first, the soonest visit first. */
export type BookingsToDecide = { bookings: BookingToDecide[]; total: number };

export const NOTHING_TO_DECIDE: BookingsToDecide = { bookings: [], total: 0 };

/** GET /api/bookings/to-decide, and the database answer behind it: {bookings: [...], total}. */
export function readBookingsToDecide(body: unknown): BookingsToDecide {
    const answer = record(body);
    const bookings = (Array.isArray(answer?.bookings) ? answer.bookings : []).flatMap((value): BookingToDecide[] => {
        const booking = readBooking(value);
        const row = record(value);
        return booking && row ? [{
            ...booking, end_at: text(row.end_at), staff_id: text(row.staff_id), branch_name: text(row.branch_name),
            queue: row.queue === true, can_move: row.can_move === true,
        }] : [];
    });
    return { bookings, total: readTotal(answer?.total, bookings.length) };
}

/** «Стрижка, Окрашивание» in the language of the screen; '' when the services are unknown. */
export function conflictServiceNames(booking: ScheduleConflictBooking, locale: 'ru' | 'ky' | 'en'): string {
    return booking.services.map((service) => getServiceName(service, locale)).filter(Boolean).join(', ');
}
