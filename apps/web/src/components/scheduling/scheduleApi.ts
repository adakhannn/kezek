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
    throw new ScheduleWriteError(
        payload.message || fallbackMessage,
        typeof payload.error === 'string' ? payload.error : null,
        readScheduleConflicts(payload),
    );
}
