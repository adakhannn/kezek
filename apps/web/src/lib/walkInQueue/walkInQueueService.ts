import type { CancelReason } from '@core-domain/booking';
import { NextResponse } from 'next/server';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { serverQueueRu } from '@/app/_components/i18n/dictionaries/serverQueue.ru';
import { createErrorResponse } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { isConflictSqlState } from '@/lib/sqlConflict';
import { toLabel } from '@/lib/time';

/**
 * The walk-in queue («Записаться следующим», docs/WALK_IN_QUEUE.md) over its service-only SQL commands
 * (migrations 20261213090000/090100). The actor always comes from the verified session of the HTTP
 * boundary; SQL checks the business, the branch, the master and the role again and locks in the
 * booking order (staff, ticket, booking). Messages are Russian; serverMessages.ts answers them in the
 * language of the request (server.queue.* dictionaries).
 */

/** The rpc port of the service client (tests pass a fake). */
export type QueueRpcPort = {
    rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
};

/** Who acts in SQL terms: the reception (owner, admin, manager, branch admin), the master, the client. */
export type QueueActorRole = 'reception' | 'staff' | 'client';
export type QueueOrigin = 'client_app' | 'client_web' | 'reception' | 'staff';
/** `return`: «Вернуть в очередь», within an hour after «Не подошёл» (20261231690000). */
export type QueueAction = 'call' | 'start' | 'done' | 'skip' | 'remove' | 'return' | 'leave';

type Failure = readonly [error: string, message: string, status: number];

const m = serverQueueRu;
const UNAVAILABLE: Failure = ['service_unavailable', m['server.queue.busy'], 503];
const FAILED: Failure = ['internal', m['server.queue.failed'], 500];

/** The SQL errors of the queue commands as public answers. Raw database text never leaves. */
const FAILURES: Readonly<Record<string, Failure>> = {
    WALK_IN_DISABLED: ['walk_in_disabled', m['server.queue.disabled'], 403],
    WALK_IN_FULL: ['walk_in_full', m['server.queue.full'], 409],
    WALK_IN_NO_TIME_TODAY: ['walk_in_no_time_today', m['server.queue.noTimeToday'], 409],
    WALK_IN_WAIT_TOO_LONG: ['walk_in_wait_too_long', m['server.queue.waitTooLong'], 409],
    WALK_IN_SHIFT_NOT_OPEN: ['walk_in_shift_not_open', m['server.queue.shiftNotOpen'], 409],
    WALK_IN_SHIFT_CLOSED: ['walk_in_shift_closed', m['server.queue.shiftClosed'], 409],
    WALK_IN_SERVICE_NOT_PERFORMED: ['walk_in_service_not_performed', m['server.queue.serviceNotPerformed'], 409],
    WALK_IN_NOT_WORKING_TODAY: ['walk_in_not_working_today', m['server.queue.notWorkingToday'], 409],
    WALK_IN_STAFF_UNAVAILABLE: ['walk_in_staff_unavailable', m['server.queue.staffUnavailable'], 409],
    WALK_IN_NO_STAFF_AVAILABLE: ['walk_in_no_staff_available', m['server.queue.noStaffAvailable'], 409],
    WALK_IN_ALREADY_QUEUED: ['walk_in_already_queued', m['server.queue.alreadyQueued'], 409],
    WALK_IN_BLOCKED: ['walk_in_blocked', m['server.queue.blocked'], 403],
    WALK_IN_DAILY_LIMIT: ['walk_in_daily_limit', m['server.queue.dailyLimit'], 429],
    WALK_IN_LOCATION_REQUIRED: ['location_required', m['server.queue.locationRequired'], 400],
    WALK_IN_LOCATION_IMPRECISE: ['location_imprecise', m['server.queue.locationImprecise'], 400],
    // The codes of a booking by time (bookingRequestService.ts): the forms open the same phone field.
    WALK_IN_PHONE_REQUIRED: ['client_phone_required', m['server.queue.phoneRequired'], 400],
    WALK_IN_PHONE_INVALID: ['invalid_client_phone', serverBookingRu['server.booking.guestPhoneInvalid'], 400],
    WALK_IN_REQUEST_CONFLICT: ['walk_in_request_conflict', m['server.queue.requestConflict'], 409],
    WALK_IN_INVALID_TRANSITION: ['walk_in_invalid_transition', m['server.queue.invalidTransition'], 409],
    // 20270102130000: «Убрать» on a client who has already left a review from the chair.
    BOOKING_HAS_REVIEW: ['walk_in_invalid_transition', m['server.queue.hasReview'], 409],
    WALK_IN_QUEUE_EMPTY: ['walk_in_queue_empty', m['server.queue.queueEmpty'], 409],
    WALK_IN_SERVICE_NOT_FOUND: ['validation', m['server.queue.serviceNotFound'], 400],
    WALK_IN_CLIENT_UNKNOWN: ['walk_in_client_unknown', m['server.queue.clientUnknown'], 400],
    INVALID_WALK_IN_REQUEST: ['validation', m['server.queue.invalidRequest'], 400],
    WALK_IN_NOT_FOUND: ['not_found', m['server.queue.notFound'], 404],
    WALK_IN_FORBIDDEN: ['forbidden', m['server.queue.forbidden'], 403],
    // The QR of a visit (20270102150000).
    VISIT_TAKEN: ['visit_taken', m['server.queue.visitTaken'], 409],
    VISIT_LINK_OLD: ['visit_link_old', m['server.queue.visitLinkOld'], 404],
    VISIT_OWN: ['visit_own', m['server.queue.visitOwn'], 403],
};

/**
 * The limits of the queue hold for the team too (docs/WALK_IN_QUEUE.md §6), but the answer is read by whoever stands at the desk: it says
 * what to do with the client instead of speaking to the client.
 */
const TEAM_FAILURES: Readonly<Record<string, Failure>> = {
    WALK_IN_FULL: ['walk_in_full', m['server.queue.teamFull'], 409],
    WALK_IN_NO_TIME_TODAY: ['walk_in_no_time_today', m['server.queue.teamNoTimeToday'], 409],
    WALK_IN_WAIT_TOO_LONG: ['walk_in_wait_too_long', m['server.queue.teamWaitTooLong'], 409],
};

const TOO_FAR = /^WALK_IN_TOO_FAR:(\d+):(\d+)$/;

/** The public answer of a failed queue command; unknown failures are logged (Sentry) without data. */
export function queueFailureResponse(error: { message: string; code?: string }, scope: string): NextResponse {
    const far = TOO_FAR.exec(error.message);
    if (far) {
        const message = m['server.queue.tooFar'].replace('{distance}', far[1]).replace('{radius}', far[2]);
        return createErrorResponse('walk_in_too_far', message, { distance_m: Number(far[1]), radius_m: Number(far[2]) }, 403);
    }
    let failure = FAILURES[error.message];
    // Lock timeout, deadlock, serialization, or the master was booked in their other business meanwhile (20270102120000): nothing
    // committed; the same request may be retried.
    if (!failure && (['55P03', '40P01', '23P01'].includes(error.code ?? '') || isConflictSqlState(error.code))) failure = UNAVAILABLE;
    if (!failure) {
        logError(scope, 'Walk-in queue command failed', { sqlState: error.code ?? null });
        failure = FAILED;
    }
    return respond(failure);
}

function respond([code, message, status]: Failure): NextResponse {
    return createErrorResponse(code, message, undefined, status);
}

/** `refusal`: the SQL code of a refused command. */
type RpcResult = { ok: true; data: unknown } | { ok: false; response: NextResponse; refusal?: string };

async function call(db: QueueRpcPort, name: string, args: Record<string, unknown>, scope: string): Promise<RpcResult> {
    let result: Awaited<ReturnType<QueueRpcPort['rpc']>>;
    try {
        result = await db.rpc(name, args);
    } catch (error) {
        logError(scope, 'Walk-in queue command could not be sent', { error });
        return { ok: false, response: respond(UNAVAILABLE) };
    }
    if (result.error) return { ok: false, response: queueFailureResponse(result.error, scope), refusal: result.error.message };
    return { ok: true, data: result.data };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function unexpected(scope: string, name: string): { ok: false; response: NextResponse } {
    logError(scope, 'Walk-in queue command returned an unexpected result', { rpc: name });
    return { ok: false, response: respond(FAILED) };
}

export type QueueEntryView = Record<string, unknown> & { id: string; status: string; booking_id: string };

function isEntry(value: unknown): value is QueueEntryView {
    return isRecord(value) && typeof value.id === 'string' && typeof value.status === 'string' && typeof value.booking_id === 'string';
}

export type QueuePreviewInput = {
    bizId: string; branchId: string; staffId: string | null; serviceIds: string[];
    actorId: string; origin: QueueOrigin;
};

/** walk_in_preview: whether and when the client would be served; no other client's data. */
export async function previewQueue(db: QueueRpcPort, input: QueuePreviewInput, scope: string) {
    const name = 'walk_in_preview';
    const result = await call(db, name, {
        p_biz: input.bizId, p_branch: input.branchId, p_staff: input.staffId, p_service_ids: input.serviceIds,
        p_actor: input.actorId, p_origin: input.origin,
    }, scope);
    if (!result.ok) return result;
    if (!isRecord(result.data) || typeof result.data.available !== 'boolean') return unexpected(scope, name);
    return { ok: true as const, data: result.data };
}

export type QueueJoinInput = {
    requestId: string; actorId: string; origin: QueueOrigin;
    payload: {
        biz_id: string; branch_id: string; staff_id: string | null; service_ids: string[];
        client_id?: string | null; client_name?: string | null; client_phone?: string | null; client_email?: string | null;
        lat?: number | null; lon?: number | null; accuracy_m?: number | null;
    };
};

/** When the client the queue has just refused would have been served: the nearest place past the longest wait, or null when it cannot be told. */
async function firstPlace(db: QueueRpcPort, { payload, actorId, origin }: QueueJoinInput, scope: string): Promise<Date | null> {
    const preview = await previewQueue(db, {
        bizId: payload.biz_id, branchId: payload.branch_id, staffId: payload.staff_id, serviceIds: payload.service_ids, actorId, origin,
    }, scope);
    if (!preview.ok) return null;
    const offers: unknown[] = payload.staff_id ? [preview.data] : Array.isArray(preview.data.options) ? preview.data.options : [];
    const starts = offers.flatMap((offer) => isRecord(offer) && offer.reason === 'wait_too_long' ? [Date.parse(String(offer.eta_start))] : [])
        .filter((start) => Number.isFinite(start));
    return starts.length > 0 ? new Date(Math.min(...starts)) : null;
}

/** The refusal in the words for the team; null: the usual answer fits them as it is. */
async function teamRefusal(db: QueueRpcPort, input: QueueJoinInput, refusal: string | undefined, scope: string, timeZone?: () => string | Promise<string>) {
    const failure = refusal ? TEAM_FAILURES[refusal] : undefined;
    if (!failure) return null;
    const start = refusal === 'WALK_IN_WAIT_TOO_LONG' && timeZone ? await firstPlace(db, input, scope) : null;
    if (!start || !timeZone) return respond(failure);
    return respond([failure[0], m['server.queue.teamWaitUntil'].replace('{time}', toLabel(start, await timeZone())), failure[2]]);
}

/**
 * walk_in_join: the ticket with its booking (source walk_in); a repeat of the key answers the same ticket.
 * `timeZone` comes from a caller of the team whose `db` may ask for a preview: «ждать пришлось бы до 19:15» needs both.
 */
export async function joinQueue(db: QueueRpcPort, input: QueueJoinInput, scope: string, timeZone?: () => string | Promise<string>) {
    const name = 'walk_in_join';
    const result = await call(db, name, {
        p_request_id: input.requestId, p_payload: input.payload, p_actor: input.actorId, p_origin: input.origin,
    }, scope);
    if (!result.ok) {
        const team = input.origin === 'reception' || input.origin === 'staff';
        return { ok: false as const, response: (team ? await teamRefusal(db, input, result.refusal, scope, timeZone) : null) ?? result.response };
    }
    const data = result.data;
    if (!isRecord(data) || !isEntry(data.entry) || typeof data.replayed !== 'boolean') return unexpected(scope, name);
    // The master's «Новый клиент»: whoever answers the request sends it at once (scheduleQueueNotification).
    return { ok: true as const, data: { entry: data.entry, replayed: data.replayed }, notifyEventId: typeof data.notify_event_id === 'string' ? data.notify_event_id : null };
}

/** walk_in_client_here: the client marked «не подошёл» says that they are at the master's place. Said twice, it is told once. */
export async function sayClientIsHere(db: QueueRpcPort, entryId: string, clientId: string, scope: string) {
    const name = 'walk_in_client_here';
    const result = await call(db, name, { p_entry_id: entryId, p_client: clientId }, scope);
    if (!result.ok) return result;
    const data = result.data;
    if (!isRecord(data) || !isEntry(data.entry)) return unexpected(scope, name);
    return { ok: true as const, entry: data.entry, notifyEventId: typeof data.notify_event_id === 'string' ? data.notify_event_id : null };
}

export type QueueCommandResult = {
    entry: QueueEntryView; changed: boolean; moved: boolean;
    conflict: Record<string, unknown> | null; notifyEventId: string | null;
    /** The visit goes on past the end of the master's working day. */
    overHours: boolean;
    /** The tickets this command has finished: «Готово» itself, or the visit that was going on before «Начать» and «Готово, следующий». */
    finished: string[];
    /** Always false since 20261231690000: «Готово» cancels nothing. Installed apps still read it. */
    released: boolean;
};

function commandResult(data: unknown): QueueCommandResult | null {
    if (!isRecord(data) || !isEntry(data.entry) || typeof data.changed !== 'boolean') return null;
    return {
        entry: data.entry,
        changed: data.changed,
        moved: data.moved === true,
        conflict: isRecord(data.conflict) ? data.conflict : null,
        notifyEventId: typeof data.notify_event_id === 'string' ? data.notify_event_id : null,
        overHours: data.over_hours === true,
        finished: Array.isArray(data.finished) ? data.finished.filter((id): id is string => typeof id === 'string') : [],
        released: data.released === true,
    };
}

export type TakeClientInput = {
    requestId: string; actorId: string; confirmed: boolean;
    payload: { biz_id: string; staff_id: string; service_ids: string[]; client_name?: string | null; client_phone?: string | null };
};

/** walk_in_take: the visit has begun, or what the master should know first (`asks`, nothing is changed). */
export async function takeClient(db: QueueRpcPort, input: TakeClientInput, scope: string) {
    const name = 'walk_in_take';
    const result = await call(db, name, {
        p_request_id: input.requestId, p_payload: input.payload, p_actor: input.actorId, p_confirmed: input.confirmed,
    }, scope);
    if (!result.ok) return result;
    const data = result.data;
    if (isRecord(data) && data.entry === null && isRecord(data.asks)) return { ok: true as const, asks: data.asks };
    // A repeat of the key answers the visit alone.
    const begun = commandResult(isRecord(data) && data.replayed === true ? { changed: false, ...data } : data);
    return begun ? { ok: true as const, asks: null, data: begun } : unexpected(scope, name);
}

/** visit_claim_issue: the QR of a visit that goes on, in place of the former one. Returns until when it is good. */
export async function issueVisitLink(db: QueueRpcPort, input: { entryId: string; actorId: string; hash: string }, scope: string) {
    const name = 'visit_claim_issue';
    const result = await call(db, name, { p_entry_id: input.entryId, p_actor: input.actorId, p_hash: input.hash }, scope);
    if (!result.ok) return result;
    return typeof result.data === 'string' ? { ok: true as const, expiresAt: result.data } : unexpected(scope, name);
}

/** visit_claim: the visit goes to the account of whoever scanned its QR, once. */
export async function claimVisit(db: QueueRpcPort, input: { hash: string; userId: string }, scope: string) {
    const name = 'visit_claim';
    const result = await call(db, name, { p_hash: input.hash, p_user: input.userId }, scope);
    if (!result.ok) return result;
    return isRecord(result.data) ? { ok: true as const, data: result.data } : unexpected(scope, name);
}

/**
 * walk_in_command through walk_in_command_recorded: one transition of a ticket (a repeat answers changed = false), with
 * its author and the reason of «Убрать» in the booking's history (20261231160000).
 */
export async function commandQueueEntry(
    db: QueueRpcPort,
    input: { entryId: string; action: QueueAction; actorId: string; as: QueueActorRole; reason?: CancelReason | null },
    scope: string,
) {
    const name = 'walk_in_command_recorded';
    const result = await call(db, name, {
        p_entry_id: input.entryId, p_action: input.action, p_actor: input.actorId, p_as: input.as,
        ...(input.reason ? { p_reason_code: input.reason.reason_code } : {}),
        ...(input.reason?.reason_text ? { p_reason_text: input.reason.reason_text } : {}),
    }, scope);
    if (!result.ok) return result;
    const data = commandResult(result.data);
    return data ? { ok: true as const, data } : unexpected(scope, name);
}

/**
 * walk_in_call_next: «Позвать следующего» of one master. `finishId` is the visit the screen shows with the master, it ends first («Готово,
 * следующий»); `expectedId` is the person the button named. A screen that is behind finishes and calls nobody else instead.
 */
export async function callNextInQueue(
    db: QueueRpcPort,
    input: { staffId: string; actorId: string; as: 'reception' | 'staff'; finishId?: string | null; expectedId?: string | null },
    scope: string,
) {
    const name = 'walk_in_call_next';
    const result = await call(db, name, {
        p_staff_id: input.staffId, p_actor: input.actorId, p_as: input.as,
        ...(input.finishId ? { p_finish: input.finishId } : {}),
        ...(input.expectedId ? { p_expected: input.expectedId } : {}),
    }, scope);
    if (!result.ok) return result;
    const data = commandResult(result.data);
    return data ? { ok: true as const, data } : unexpected(scope, name);
}

/** walk_in_staff_queue: the queue screen of the reception (a branch) or of the master (own queue). */
export async function readStaffQueue(
    db: QueueRpcPort,
    input: { bizId: string; branchId: string | null; staffId: string | null; actorId: string; as: 'reception' | 'staff' },
    scope: string,
) {
    const name = 'walk_in_staff_queue';
    const result = await call(db, name, {
        p_biz: input.bizId, p_branch: input.branchId, p_staff: input.staffId, p_actor: input.actorId, p_as: input.as,
    }, scope);
    if (!result.ok) return result;
    if (!isRecord(result.data) || !Array.isArray(result.data.staff)) return unexpected(scope, name);
    return { ok: true as const, data: result.data };
}

/** walk_in_client_entries: the client's own tickets (active ones and those closed in the last 30 minutes). */
export async function readClientEntries(db: QueueRpcPort, clientId: string, scope: string) {
    const name = 'walk_in_client_entries';
    const result = await call(db, name, { p_client: clientId }, scope);
    if (!result.ok) return result;
    if (!Array.isArray(result.data) || !result.data.every(isEntry)) return unexpected(scope, name);
    return { ok: true as const, data: result.data as QueueEntryView[] };
}

/** The command answer of the API: the ticket, whether it moved, the booking by time it goes on over, and whom it finished. */
export function commandPayload(result: QueueCommandResult) {
    return {
        entry: result.entry, changed: result.changed, moved: result.moved, conflict: result.conflict,
        over_hours: result.overHours, finished: result.finished, released: result.released,
    };
}

/**
 * The shift of a master was closed: their waiting and called tickets of that day end (expired, «queue_closed»
 * to the client), a serving one ends as done (walk_in_close_staff_day). Without it the cron did it within
 * 5 minutes. Never fails the shift close: the close is already saved; a failure is logged and the cron
 * catches up.
 */
export async function closeQueueAfterShift(
    db: QueueRpcPort,
    input: { staffId: string; actorId: string; as: 'reception' | 'staff' },
    scope: string,
): Promise<number | null> {
    try {
        const { data, error } = await db.rpc('walk_in_close_staff_day', {
            p_staff_id: input.staffId, p_actor: input.actorId, p_as: input.as, p_reason: 'shift_closed',
        });
        if (error) {
            logError(scope, 'Walk-in queue was not closed with the shift; the cron closes it', { sqlState: error.code ?? null });
            return null;
        }
        return typeof data === 'number' ? data : null;
    } catch (error) {
        logError(scope, 'Walk-in queue was not closed with the shift; the cron closes it', { error });
        return null;
    }
}
