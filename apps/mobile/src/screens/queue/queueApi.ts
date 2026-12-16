import type { CancelReason } from '@core-domain/booking';

import type { Translate } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { acknowledgeBookingRequest, getBookingRequestKey } from '../../lib/bookingRequest';
import { getApiErrorCode, getApiErrorStatus, getErrorMessage, getRawErrorMessage } from '../../lib/errors';
import { STAFF_ID_HEADER } from '../../lib/staffSelectionStorage';
import { supabase } from '../../lib/supabase';

/*
 * The live queue of the reception and of the master (docs/WALK_IN_QUEUE.md §10, contracts in
 * docs/api/BUSINESS_WORKFLOWS.md «Живая очередь: ресепшен» and docs/api/STAFF_AND_FINANCE.md «Живая очередь
 * мастера»). The reception routes check managerAccessToBusiness on the target's business for the Bearer token;
 * the master routes act as the staff card named by X-Kezek-Staff-Id. Every answer is { ok, data | error }.
 */

export type QueueMode = 'off' | 'staff' | 'clients';

export type QueueSettings = {
    mode: QueueMode;
    max_waiting: number;
    max_wait_min: number;
    call_timeout_min: number;
    join_radius_m: number | null;
    requires_shift: boolean;
};

export type QueueService = { id: string; name_ru: string; name_ky?: string | null; name_en?: string | null; duration_min?: number | null };

/** A ticket as the salon sees it (walk_in_entry_view for the reception and the master). */
export type QueueEntry = {
    id: string;
    status: string;
    booking_id: string;
    staff_id: string;
    branch_id?: string;
    start_at: string;
    end_at: string;
    eta_start?: string | null;
    position?: number | null;
    people_ahead?: number | null;
    joined_at: string;
    called_at?: string | null;
    serving_at?: string | null;
    services: QueueService[];
    client_id?: string | null;
    client_name?: string | null;
    client_phone?: string | null;
};

/** One master of the board: the shift status of today (staff_shifts.status or null) and the active tickets. */
export type QueueStaff = { staff_id: string; name: string; working_today: boolean; shift: string | null; entries: QueueEntry[] };

export type QueueBoard = { queue_day: string | null; settings: QueueSettings; staff: QueueStaff[] };

/** The booking in the way when «Позвать» could not move the ticket to now (§4.3). */
export type QueueConflict = { booking_id?: string; start_at: string; end_at?: string; walk_in?: boolean; client_name?: string | null };

export type QueueCommandResult = { entry: QueueEntry | null; changed: boolean; moved: boolean; conflict: QueueConflict | null; released: boolean };

export type QueueAction = 'call' | 'start' | 'done' | 'skip' | 'remove';

/** Who acts: the reception (owner, admin, manager) or the master as one staff card. */
export type QueueActor = { kind: 'reception' } | { kind: 'staff'; staffId: string };

export const QUEUE_POLL_MS = 15_000;

/**
 * Whether the salon sees its queue: while it is on, and after the owner turned it off as long as today's tickets
 * remain (they are served to the end of the day, §4.8). New tickets need the queue on.
 */
export function queueVisible(board: QueueBoard | null | undefined): board is QueueBoard {
    if (!board) return false;
    return board.settings.mode !== 'off' || board.staff.some((member) => member.entries.length > 0);
}

/** Active ticket states, in the order the board shows them. */
export const ACTIVE_STATUSES = ['serving', 'called', 'waiting'] as const;

const SETTINGS_DEFAULTS: QueueSettings = {
    mode: 'off', max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: 500, requires_shift: true,
};

type Envelope = { ok?: boolean; data?: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function num(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The settings of an answer; an older server or a missing field reads as the queue being off. */
export function parseQueueSettings(value: unknown): QueueSettings {
    if (!isRecord(value)) return SETTINGS_DEFAULTS;
    const mode = value.mode === 'staff' || value.mode === 'clients' ? value.mode : 'off';
    return {
        mode,
        max_waiting: num(value.max_waiting, SETTINGS_DEFAULTS.max_waiting),
        max_wait_min: num(value.max_wait_min, SETTINGS_DEFAULTS.max_wait_min),
        call_timeout_min: num(value.call_timeout_min, SETTINGS_DEFAULTS.call_timeout_min),
        join_radius_m: value.join_radius_m === null ? null : num(value.join_radius_m, SETTINGS_DEFAULTS.join_radius_m ?? 500),
        requires_shift: value.requires_shift !== false,
    };
}

function parseEntry(value: unknown): QueueEntry | null {
    if (!isRecord(value) || typeof value.id !== 'string' || typeof value.status !== 'string' || typeof value.booking_id !== 'string') return null;
    return {
        ...(value as unknown as QueueEntry),
        services: Array.isArray(value.services) ? (value.services as unknown[]).filter(isRecord) as unknown as QueueService[] : [],
    };
}

const STATUS_ORDER: Record<string, number> = { serving: 0, called: 1, waiting: 2 };

/** The board of a GET answer; unknown rows are dropped, tickets keep the server order inside a state. */
export function parseQueueBoard(data: unknown): QueueBoard {
    if (!isRecord(data)) throw new Error('Unexpected queue answer');
    const staff = Array.isArray(data.staff) ? data.staff : [];
    return {
        queue_day: typeof data.queue_day === 'string' ? data.queue_day : null,
        settings: parseQueueSettings(data.settings),
        staff: staff.filter(isRecord).filter((row) => typeof row.staff_id === 'string').map((row) => ({
            staff_id: row.staff_id as string,
            name: typeof row.name === 'string' ? row.name : '',
            working_today: row.working_today === true,
            shift: typeof row.shift === 'string' ? row.shift : null,
            entries: (Array.isArray(row.entries) ? row.entries : [])
                .map(parseEntry)
                .filter((entry): entry is QueueEntry => entry !== null && entry.status in STATUS_ORDER)
                .map((entry, index) => ({ entry, index }))
                .sort((a, b) => STATUS_ORDER[a.entry.status] - STATUS_ORDER[b.entry.status] || a.index - b.index)
                .map(({ entry }) => entry),
        })),
    };
}

function unwrap(response: Envelope): unknown {
    if (response?.ok !== true || response.data === undefined) throw new Error('Unexpected queue answer');
    return response.data;
}

function staffHeaders(staffId: string): Record<string, string> {
    return { [STAFF_ID_HEADER]: staffId };
}

/** GET /api/dashboard/queue?branch_id=: the masters of the branch today and their tickets. */
export async function fetchReceptionQueue(branchId: string): Promise<QueueBoard> {
    const response = await apiRequest<Envelope>(`/api/dashboard/queue?branch_id=${encodeURIComponent(branchId)}`);
    return parseQueueBoard(unwrap(response));
}

/** GET /api/staff/queue: the master's own queue (one master). */
export async function fetchStaffQueue(staffId: string): Promise<QueueBoard> {
    const response = await apiRequest<Envelope>('/api/staff/queue', { headers: staffHeaders(staffId) });
    return parseQueueBoard(unwrap(response));
}

function commandResult(data: unknown): QueueCommandResult {
    if (!isRecord(data)) throw new Error('Unexpected queue answer');
    const conflict = isRecord(data.conflict) && typeof data.conflict.start_at === 'string' ? data.conflict as unknown as QueueConflict : null;
    return {
        entry: parseEntry(data.entry),
        changed: data.changed !== false,
        moved: data.moved === true,
        conflict,
        released: data.released === true || isRecord(data.released),
    };
}

/** POST …/queue/[id]/{call,start,done,skip,remove}; «remove» cancels the booking and says why; the master has none. */
export async function runQueueAction(actor: QueueActor, entryId: string, action: QueueAction, reason?: CancelReason): Promise<QueueCommandResult> {
    const id = encodeURIComponent(entryId);
    const response = actor.kind === 'reception'
        ? await apiRequest<Envelope>(`/api/dashboard/queue/${id}/${action}`, {
            method: 'POST',
            ...(reason ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(reason) } : {}),
        })
        : await apiRequest<Envelope>(`/api/staff/queue/${id}/${action}`, { method: 'POST', headers: staffHeaders(actor.staffId) });
    return commandResult(unwrap(response));
}

/** «Позвать следующего» of one master. */
export async function callNextInQueue(actor: QueueActor, staffId: string): Promise<QueueCommandResult> {
    const response = actor.kind === 'reception'
        ? await apiRequest<Envelope>(`/api/dashboard/queue/staff/${encodeURIComponent(staffId)}/call-next`, { method: 'POST' })
        : await apiRequest<Envelope>('/api/staff/queue/call-next', { method: 'POST', headers: staffHeaders(actor.staffId) });
    return commandResult(unwrap(response));
}

/** The client of a ticket added at the desk: an account (with the phone or e-mail it was found by), a name and phone, or nobody. */
export type QueueClient = {
    client_id?: string | null;
    client_name?: string | null;
    client_phone?: string | null;
    client_email?: string | null;
};

export type ReceptionQueueAdd = { branch_id: string; staff_id: string | null; service_ids: string[] } & QueueClient;
export type StaffQueueAdd = { branch_id?: string; service_ids: string[]; client_name?: string | null; client_phone?: string | null };

/** Only the fields that carry a value: the routes are strict and an older server knows no client_email. */
function compact<T extends Record<string, unknown>>(body: T): Partial<T> {
    return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined && value !== null && value !== '')) as Partial<T>;
}

/**
 * Adds a ticket. The Idempotency-Key is kept per account and request until the server answers, so a retry after
 * a lost answer gets the same ticket instead of a second one (the same store as internal bookings).
 */
export async function addToQueue(
    input: { actor: { kind: 'reception' }; body: ReceptionQueueAdd } | { actor: { kind: 'staff'; staffId: string }; body: StaffQueueAdd },
): Promise<QueueEntry> {
    const { data: { session } } = await supabase.auth.getSession();
    const userId = session?.user?.id;
    if (!userId) throw new Error('Not signed in');
    const body = compact(input.body as Record<string, unknown>);
    const identity = { kind: 'walk_in', actor: input.actor, payload: body };
    const requestId = await getBookingRequestKey(userId, identity);
    const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Idempotency-Key': requestId };
    if (input.actor.kind === 'staff') headers[STAFF_ID_HEADER] = input.actor.staffId;
    const response = await apiRequest<Envelope>(input.actor.kind === 'reception' ? '/api/dashboard/queue' : '/api/staff/queue', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
    });
    const data = unwrap(response);
    const entry = isRecord(data) ? parseEntry(data.entry) : null;
    if (!entry) throw new Error('Unexpected queue answer');
    try { await acknowledgeBookingRequest(userId, identity, requestId); } catch { /* A kept key safely replays the same ticket. */ }
    return entry;
}

/**
 * The text of a failed queue call: the server's own message (it comes in the app language with an `error`
 * code such as walk_in_full or walk_in_invalid_transition), otherwise the usual text by status.
 */
export function queueErrorMessage(error: unknown, fallback: string, t: Translate): string {
    const code = getApiErrorCode(error);
    const status = getApiErrorStatus(error);
    const message = getRawErrorMessage(error).trim();
    if (code && code !== 'internal' && status !== 401 && message && message !== code && !/^HTTP \d{3}/.test(message)) return message;
    return getErrorMessage(error, fallback, t);
}

/** Active tickets that hold a place in the line (waiting and called): the shift close warning counts them. */
export function waitingCount(board: QueueBoard | null | undefined): number {
    if (!board) return 0;
    return board.staff.reduce((sum, member) => sum + member.entries.filter((entry) => entry.status === 'waiting' || entry.status === 'called').length, 0);
}

/**
 * How many people wait in the master's queue, for the shift close warning (§4.8: the server cancels their
 * places with the shift). 0 when the queue cannot be read: the usual question is asked then.
 */
export async function readStaffQueueWaiting(staffId: string): Promise<number> {
    try {
        return waitingCount(await fetchStaffQueue(staffId));
    } catch {
        return 0;
    }
}

/** Whole minutes between two moments, never negative. */
export function minutesBetween(from: string | null | undefined, now: Date): number {
    if (!from) return 0;
    const start = new Date(from).getTime();
    if (!Number.isFinite(start)) return 0;
    return Math.max(0, Math.floor((now.getTime() - start) / 60_000));
}

/** After «Позвать»: whether call_timeout_min passed (then the salon sees «Не подошёл?»). */
export function callTimedOut(entry: QueueEntry, timeoutMin: number, now: Date, snoozedAt?: number): boolean {
    if (entry.status !== 'called' || !entry.called_at) return false;
    const since = Math.max(new Date(entry.called_at).getTime(), snoozedAt ?? 0);
    return now.getTime() - since >= timeoutMin * 60_000;
}
