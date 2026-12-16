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

/**
 * The bookings of a refused absence, week, day, branch hours or transfer: the JSON body {details: [...], total}.
 * A server without the names answers {id, start_at} (or nothing but the message): those are read as they are.
 */
export function readScheduleConflicts(body: unknown): ScheduleConflicts {
    const answer = record(body);
    const rows = Array.isArray(answer?.details) ? answer.details : [];
    const bookings = rows.flatMap((value): ScheduleConflictBooking[] => {
        const row = record(value);
        const id = text(row?.id);
        const start = text(row?.start_at);
        if (!row || !id || !start || Number.isNaN(Date.parse(start))) return [];
        const services = (Array.isArray(row.services) ? row.services : []).flatMap((service) => {
            const names = record(service);
            return names ? [{ name_ru: text(names.name_ru), name_ky: text(names.name_ky), name_en: text(names.name_en) }] : [];
        });
        return [{ id, start_at: start, timezone: text(row.timezone), client_name: text(row.client_name), staff_name: text(row.staff_name), services }];
    });
    const total = typeof answer?.total === 'number' && Number.isSafeInteger(answer.total) ? answer.total : 0;
    return { bookings, total: Math.max(total, bookings.length) };
}

/** «Стрижка, Окрашивание» in the language of the screen; '' when the services are unknown. */
export function conflictServiceNames(booking: ScheduleConflictBooking, locale: 'ru' | 'ky' | 'en'): string {
    return booking.services.map((service) => getServiceName(service, locale)).filter(Boolean).join(', ');
}
