/**
 * «Попросить выходной» (step 9 of docs/design/SCHEDULE_SIMPLIFICATION.md, docs/EXPLICIT_STAFF_SCHEDULES.md): a master asks for days off,
 * the owner approves (the days become «Не работает») or declines. The answers of /api/staff/me/time-off-requests and
 * /api/dashboard/schedule/time-off-requests, read by the site and the app alike. Days are business-local «YYYY-MM-DD», both ends
 * included. Pure: no React, no Supabase.
 */

/** expired: still pending when its last day passed; the owner never answered. */
export type TimeOffRequestStatus = 'pending' | 'approved' | 'declined' | 'cancelled' | 'expired';

export type TimeOffRequest = {
    id: string;
    staffId: string;
    /** The owner's list names the master; the master's own list does not. */
    staffName: string | null;
    from: string;
    to: string;
    comment: string | null;
    status: TimeOffRequestStatus;
    createdAt: string;
    decidedAt: string | null;
    /** The owner's words with the answer. */
    note: string | null;
};

export type TimeOffRequestList = { today: string; items: TimeOffRequest[] };

/** The longest request: 93 days, both ends included (the database refuses more). */
export const TIME_OFF_REQUEST_MAX_DAYS = 93;
export const TIME_OFF_REQUEST_TEXT_MAX = 240;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES: readonly TimeOffRequestStatus[] = ['pending', 'approved', 'declined', 'cancelled', 'expired'];
const isDay = (value: unknown): value is string => typeof value === 'string' && DAY_RE.test(value);
const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null);
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** Days from `from` to `to`, both included. */
export function timeOffRequestDays(from: string, to: string): number {
    return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** What the form may send: null, or why not («past», «order», «long», «text»). */
export function timeOffRequestProblem(input: { from: string; to: string; comment?: string | null }, today: string): 'past' | 'order' | 'long' | 'text' | null {
    if (!isDay(input.from) || !isDay(input.to) || input.from < today) return 'past';
    if (input.to < input.from) return 'order';
    if (timeOffRequestDays(input.from, input.to) > TIME_OFF_REQUEST_MAX_DAYS) return 'long';
    if ((input.comment ?? '').length > TIME_OFF_REQUEST_TEXT_MAX) return 'text';
    return null;
}

/** The status a row of the database shows on `today`. */
export function timeOffRequestStatus(status: unknown, to: string, today: string): TimeOffRequestStatus {
    if (status === 'pending') return to < today ? 'expired' : 'pending';
    return STATUSES.includes(status as TimeOffRequestStatus) ? status as TimeOffRequestStatus : 'cancelled';
}

/** One request of an API answer; null when it is not one. */
export function readTimeOffRequest(value: unknown): TimeOffRequest | null {
    const row = record(value);
    if (!row || typeof row.id !== 'string' || typeof row.staffId !== 'string' || !isDay(row.from) || !isDay(row.to)) return null;
    if (!STATUSES.includes(row.status as TimeOffRequestStatus)) return null;
    return {
        id: row.id,
        staffId: row.staffId,
        staffName: text(row.staffName),
        from: row.from,
        to: row.to,
        comment: text(row.comment),
        status: row.status as TimeOffRequestStatus,
        createdAt: typeof row.createdAt === 'string' ? row.createdAt : '',
        decidedAt: typeof row.decidedAt === 'string' ? row.decidedAt : null,
        note: text(row.note),
    };
}

/** The list of an API answer; null when it is not one. Unknown rows are dropped. */
export function readTimeOffRequestList(value: unknown): TimeOffRequestList | null {
    const data = record(value);
    if (!data || !isDay(data.today) || !Array.isArray(data.items)) return null;
    return { today: data.today, items: data.items.map(readTimeOffRequest).filter((item): item is TimeOffRequest => item !== null) };
}

/** The push of a schedule notice ({ type: 'schedule', event, bizId, staffId? }): the master's events carry his card. */
export type SchedulePushEvent = 'time_off_requested' | 'time_off_request_approved' | 'time_off_request_declined' | 'schedule_changed';
export type SchedulePushData = { type: 'schedule'; event: SchedulePushEvent; bizId: string; staffId?: string; requestId?: string };
