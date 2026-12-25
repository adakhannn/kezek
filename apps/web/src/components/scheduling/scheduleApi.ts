import { readScheduleConflicts, type ScheduleConflicts } from '@shared-client/scheduleConflicts';

import { pagesChanged } from '@/lib/pagesChanged';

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
    if (!response.ok || !payload.ok) throw refusal(payload, fallbackMessage);
    pagesChanged();
}

function refusal(payload: { message?: string; error?: unknown }, fallbackMessage: string) {
    return new ScheduleWriteError(
        payload.message || fallbackMessage,
        typeof payload.error === 'string' ? payload.error : null,
        readScheduleConflicts(payload),
    );
}

/**
 * «Не работает» for one date or a period (POST /api/staff/[id]/time-off): returns how many bookings were left to decide.
 * `closeWithBookings` is «Закрыть и решить позже»; `confirmOverRule` answers a 409 day_off_occupied.
 */
export async function postTimeOff(endpoint: string, body: { from: string; to: string; reason?: string; closeWithBookings?: boolean; confirmOverRule?: boolean },
    fallbackMessage: string): Promise<number> {
    const { closeWithBookings, confirmOverRule, reason, ...dates } = body;
    const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...dates, ...(reason ? { reason } : {}), ...(closeWithBookings ? { closeWithBookings: true } : {}), ...(confirmOverRule ? { confirmOverRule: true } : {}) }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) throw refusal(payload, fallbackMessage);
    pagesChanged();
    return Number(payload.data?.openBookings) || 0;
}

/** PATCH /api/staff/[id]/time-off: cancel an absence (`{id}`) or end it today («Выйти раньше», `endEarly`). */
export async function patchTimeOff(endpoint: string, body: { id: string; endEarly?: true }, fallbackMessage: string): Promise<void> {
    const response = await fetch(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) throw refusal(payload, fallbackMessage);
    pagesChanged();
}
