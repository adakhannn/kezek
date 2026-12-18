import { readScheduleConflicts } from '@shared-client/scheduleConflicts';
import { readTimeOffRequest, readTimeOffRequestList, type TimeOffRequest, type TimeOffRequestList } from '@shared-client/timeOffRequests';

import { ScheduleWriteError } from './scheduleApi';
import { formatScheduleDate } from './scheduleDays';

export const STAFF_REQUESTS_ENDPOINT = '/api/staff/me/time-off-requests';
export const OWNER_REQUESTS_ENDPOINT = '/api/dashboard/schedule/time-off-requests';

/** «20 декабря» or «20 декабря – 25 декабря» (the year only when it is not this year). */
export function requestRangeLabel(request: Pick<TimeOffRequest, 'from' | 'to'>, locale: string, today: string): string {
    const from = formatScheduleDate(request.from, locale, today);
    return request.from === request.to ? from : `${from} – ${formatScheduleDate(request.to, locale, today)}`;
}

type Payload = { ok?: boolean; data?: unknown; message?: string; error?: unknown };

async function send(url: string, init: RequestInit, fallback: string): Promise<unknown> {
    const response = await fetch(url, { cache: 'no-store', ...init });
    const payload = await response.json().catch(() => ({})) as Payload;
    if (response.ok && payload.ok) return payload.data;
    throw new ScheduleWriteError(payload.message || fallback, typeof payload.error === 'string' ? payload.error : response.status === 503 ? 'unavailable' : null,
        readScheduleConflicts(payload));
}

/** The list; null when the feature is not in this database (503) or the answer is not one: the block hides itself. */
export async function fetchTimeOffRequests(url: string, headers: HeadersInit | undefined, fallback: string): Promise<TimeOffRequestList | null> {
    const response = await fetch(url, { cache: 'no-store', headers });
    if (response.status === 503) return null;
    const payload = await response.json().catch(() => ({})) as Payload;
    if (!response.ok || !payload.ok) throw new Error(payload.message || fallback);
    return readTimeOffRequestList(payload.data);
}

const json = (body: unknown, headers?: HeadersInit): RequestInit => ({
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(headers as Record<string, string> | undefined) }, body: JSON.stringify(body),
});

export async function askTimeOff(body: { from: string; to: string; comment: string | null }, headers: HeadersInit | undefined, fallback: string): Promise<TimeOffRequest | null> {
    return readTimeOffRequest(await send(STAFF_REQUESTS_ENDPOINT, json(body, headers), fallback));
}

export async function withdrawTimeOff(id: string, headers: HeadersInit | undefined, fallback: string): Promise<void> {
    await send(`${STAFF_REQUESTS_ENDPOINT}/${encodeURIComponent(id)}/cancel`, json({}, headers), fallback);
}

/** Approve or decline; returns the bookings an approval left to decide («Закрыть и решить позже»). */
export async function decideTimeOff(id: string, body: { decision: 'approve' | 'decline'; note?: string | null; closeWithBookings?: boolean; confirmOverRule?: boolean },
    fallback: string): Promise<number> {
    const data = await send(`${OWNER_REQUESTS_ENDPOINT}/${encodeURIComponent(id)}`, json({
        decision: body.decision,
        ...(body.note ? { note: body.note } : {}),
        ...(body.closeWithBookings ? { closeWithBookings: true } : {}),
        ...(body.confirmOverRule ? { confirmOverRule: true } : {}),
    }), fallback) as { openBookings?: unknown } | null;
    return Number(data?.openBookings) || 0;
}
