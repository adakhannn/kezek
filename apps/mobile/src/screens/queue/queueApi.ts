import type { CancelReason } from '@core-domain/booking';
import {
    AHEAD_UNKNOWN, DAY_AHEAD_TIMEOUT_MS, parseStaffDayAhead, type QueueBookingByTime, type QueueConflictView, type QueueEntryPlan, type QueueStaffPlan, type QueueTicketAction, type StaffDayAhead,
} from '@shared-client/queueBoard';
import { parseTakeAsks, type TakeAsks } from '@shared-client/takeClient';

import type { Translate } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { acknowledgeBookingRequest, getBookingRequestKey } from '../../lib/bookingRequest';
import { getApiErrorCode, getApiErrorStatus, getErrorMessage, getRawErrorMessage } from '../../lib/errors';
import { STAFF_ID_HEADER } from '../../lib/staffSelectionStorage';
import { supabase } from '../../lib/supabase';
import { bizHeaders } from '../manage/assistant/assistantApi';

/*
 * The live queue of the reception and of the master (docs/WALK_IN_QUEUE.md §10, contracts in
 * docs/api/BUSINESS_WORKFLOWS.md «Живая очередь: ресепшен» and docs/api/STAFF_AND_FINANCE.md «Живая очередь
 * мастера»). The reception routes check managerAccessToBusiness on the target's business for the Bearer token;
 * the master routes act as the staff card named by X-Kezek-Staff-Id. Every answer is { ok, data | error }.
 * The rules both the site and the app show (who is next, which buttons) are in @shared-client/queueBoard.
 */

export type QueueMode = 'off' | 'staff' | 'clients';

export type QueueSettings = {
    mode: QueueMode;
    max_waiting: number;
    max_wait_min: number;
    call_timeout_min: number;
    join_radius_m: number | null;
    requires_shift: boolean;
    /** False while «Финансы» are off: nobody opens a shift then. */
    shifts: boolean;
};

export type QueueService = { id: string; name_ru: string; name_ky?: string | null; name_en?: string | null; duration_min?: number | null };

/** A ticket as the salon sees it (walk_in_entry_view for the reception and the master). */
export type QueueEntry = QueueEntryPlan & {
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

/** One master of the board: the shift status of today (staff_shifts.status or null) and the tickets. */
export type QueueStaff = QueueStaffPlan & {
    staff_id: string;
    name: string;
    working_today: boolean;
    shift: string | null;
    /** With the master, called, waiting; whoever waits is in the order of joining. */
    entries: QueueEntry[];
    /** «Не подошёл» within the last hour: they can still be put back. */
    recent: QueueEntry[];
    /** The bookings by time around the queue: the one that is going on and those after it. */
    bookings: QueueBookingByTime[];
};

export type QueueBoard = { queue_day: string | null; settings: QueueSettings; staff: QueueStaff[] };

/** The booking the visit goes on over: «Позвать» and «Начать» always bring the client to now (§4.3), and this one says what to do. */
export type QueueConflict = QueueConflictView;

export type QueueCommandResult = { entry: QueueEntry | null; changed: boolean; moved: boolean; conflict: QueueConflict | null; overHours: boolean };

export type QueueAction = QueueTicketAction;

/** Who acts: the reception (owner, admin, manager) or the master as one staff card of a business. */
export type QueueActor = { kind: 'reception' } | { kind: 'staff'; staffId: string; bizId: string };

export const QUEUE_POLL_MS = 15_000;

/**
 * Whether the salon sees its queue: while it is on, and after the owner turned it off as long as today's tickets
 * wait (they are served to the end of the day, §4.8). New tickets need the queue on. Whoever sits with a master is no queue: «Принять
 * клиента» works without one (§17).
 */
export function queueVisible(board: QueueBoard | null | undefined): board is QueueBoard {
    if (!board) return false;
    return board.settings.mode !== 'off' || board.staff.some((member) => member.entries.some((entry) => entry.status !== 'serving'));
}

const SETTINGS_DEFAULTS: QueueSettings = {
    mode: 'off', max_waiting: 5, max_wait_min: 120, call_timeout_min: 5, join_radius_m: 500, requires_shift: true, shifts: true,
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
        shifts: value.shifts !== false,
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

const entriesOf = (value: unknown): QueueEntry[] =>
    (Array.isArray(value) ? value : []).map(parseEntry).filter((entry): entry is QueueEntry => entry !== null);

const bookingsOf = (value: unknown): QueueBookingByTime[] =>
    (Array.isArray(value) ? value : []).filter(isRecord)
        .filter((row) => typeof row.id === 'string' && typeof row.start_at === 'string' && typeof row.end_at === 'string') as unknown as QueueBookingByTime[];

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
            accepts: row.accepts !== false,
            delay_min: typeof row.delay_min === 'number' ? row.delay_min : null,
            day_end: typeof row.day_end === 'string' ? row.day_end : null,
            bookings: bookingsOf(row.bookings),
            recent: entriesOf(row.recent),
            entries: entriesOf(row.entries)
                .filter((entry) => entry.status in STATUS_ORDER)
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
    const conflict = isRecord(data.conflict) && typeof data.conflict.start_at === 'string' && typeof data.conflict.end_at === 'string'
        ? data.conflict as unknown as QueueConflict : null;
    return {
        entry: parseEntry(data.entry),
        changed: data.changed !== false,
        moved: data.moved === true,
        conflict,
        overHours: data.over_hours === true,
    };
}

/** POST …/queue/[id]/{call,start,done,skip,return,remove}; «remove» cancels the booking and says why; the master has none. */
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

/**
 * «Позвать следующего» of one master: what the button showed. `entryId` is the person to call; `finishId` («Готово, следующий») is the
 * visit with the master, it ends first. A screen that is behind finishes and calls nobody else.
 */
export async function callNextInQueue(actor: QueueActor, staffId: string, next: { entryId: string; finishId: string | null }): Promise<QueueCommandResult> {
    const init = (headers: Record<string, string> = {}) => ({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ entry_id: next.entryId, ...(next.finishId ? { finish_id: next.finishId } : {}) }),
    });
    const response = actor.kind === 'reception'
        ? await apiRequest<Envelope>(`/api/dashboard/queue/staff/${encodeURIComponent(staffId)}/call-next`, init())
        : await apiRequest<Envelope>('/api/staff/queue/call-next', init(staffHeaders(actor.staffId)));
    return commandResult(unwrap(response));
}

/**
 * Whether the client of a booking by time came (the time they leave free goes to the queue). A master says only «Пришёл», on an own
 * visit and while «Финансы» are off (docs/BUSINESS_SECTIONS.md).
 */
export async function markQueueAttendance(actor: QueueActor, bookingId: string, attended: boolean): Promise<void> {
    const id = encodeURIComponent(bookingId);
    if (actor.kind === 'staff') {
        await apiRequest(`/api/bookings/${id}/mark-own-visit`, { method: 'POST', headers: bizHeaders(actor.bizId) });
        return;
    }
    await apiRequest(`/api/bookings/${id}/mark-attendance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attended }),
    });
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

export type TakeClientInput = { service_ids: string[]; client_name?: string | null; client_phone?: string | null };
/** The visit has begun, or what the master should know first. */
export type TakeClientAnswer = { asks: TakeAsks; begun: null } | { asks: null; begun: QueueCommandResult };

/**
 * «Принять клиента» (POST /api/staff/queue/take, docs/WALK_IN_QUEUE.md §17). The open form gives its own key, also
 * when it is confirmed: a retry after a lost answer finds the visit that goes on. Not a kept key of the same body, as for a booking: the
 * next client with the same service and no name is another visit.
 */
export async function takeClient(staffId: string, input: TakeClientInput, confirmed: boolean, requestId: string): Promise<TakeClientAnswer> {
    const body = compact(input as Record<string, unknown>);
    const data = unwrap(await apiRequest<Envelope>('/api/staff/queue/take', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestId, ...staffHeaders(staffId) },
        body: JSON.stringify(confirmed ? { ...body, confirmed } : body),
    }));
    const asks = parseTakeAsks(data);
    return asks ? { asks, begun: null } : { asks: null, begun: commandResult(data) };
}

/** POST /api/staff/queue/[id]/visit-link: the address of the QR by which the client keeps this visit. */
export async function fetchVisitLink(staffId: string, entryId: string): Promise<string> {
    const data = unwrap(await apiRequest<Envelope>(`/api/staff/queue/${encodeURIComponent(entryId)}/visit-link`, { method: 'POST', headers: staffHeaders(staffId) }));
    if (!isRecord(data) || typeof data.url !== 'string') throw new Error('Unexpected queue answer');
    return data.url;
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

/**
 * Who is still ahead of the master today, for the question «Закрыть смену?» (§4.8): the places in the queue end with the shift, the bookings
 * by time stay. When it cannot be read, the question says so; the person waits for it with the button pressed, so not for long.
 */
export async function readStaffDayAhead(staffId: string): Promise<StaffDayAhead> {
    try {
        const data = unwrap(await apiRequest<Envelope>('/api/staff/queue', { headers: staffHeaders(staffId), timeoutMs: DAY_AHEAD_TIMEOUT_MS }));
        const own: unknown = isRecord(data) && Array.isArray(data.staff) ? data.staff[0] : null;
        return parseStaffDayAhead(isRecord(own) ? own.ahead : null);
    } catch {
        return AHEAD_UNKNOWN;
    }
}

/** The same for the owner who closes the shift of a master: GET /api/dashboard/queue/staff/[staffId]. */
export async function readManagedDayAhead(staffId: string): Promise<StaffDayAhead> {
    try {
        return parseStaffDayAhead(unwrap(await apiRequest<Envelope>(`/api/dashboard/queue/staff/${encodeURIComponent(staffId)}`, { timeoutMs: DAY_AHEAD_TIMEOUT_MS })));
    } catch {
        return AHEAD_UNKNOWN;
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
