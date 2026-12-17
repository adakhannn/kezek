import { readScheduleConflicts, type ScheduleConflicts } from '@shared-client/scheduleConflicts';

/** A refused schedule write: the server's (localized) message and the bookings in the way. */
export class ScheduleWriteError extends Error {
    constructor(message: string, readonly code: string | null, readonly conflicts: ScheduleConflicts) {
        super(message);
    }
}

/** POST /api/staff/[id]/schedule (publish a week or a day, or `action: 'reset-day'`). */
export async function postSchedule(endpoint: string, body: unknown, fallbackMessage: string): Promise<void> {
    const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (response.ok && payload.ok) return;
    throw refusal(payload, fallbackMessage);
}

function refusal(payload: { message?: string; error?: unknown }, fallbackMessage: string) {
    return new ScheduleWriteError(
        payload.message || fallbackMessage,
        typeof payload.error === 'string' ? payload.error : null,
        readScheduleConflicts(payload),
    );
}

/**
 * «Закрыть и решить позже» for one date (POST /api/staff/[id]/time-off with closeWithBookings): returns how many bookings
 * were left to decide. `confirmOverRule` answers a 409 day_off_occupied.
 */
export async function closeDayLater(endpoint: string, date: string, confirmOverRule: boolean, fallbackMessage: string): Promise<number> {
    const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: date, to: date, closeWithBookings: true, ...(confirmOverRule ? { confirmOverRule: true } : {}) }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) throw refusal(payload, fallbackMessage);
    return Number(payload.data?.openBookings) || 0;
}
