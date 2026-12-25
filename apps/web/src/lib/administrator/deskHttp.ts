import { CLIENT_IMPORT_NAME_MAX } from '@shared-client/clientImport';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { administratorBookingNotFound, administratorForbidden, requireAdministrator, requireAdministratorOfBooking, requireAdministratorOfBranch } from './access';
import { maskClientPhone } from './phoneMask';

import { serverAdministratorsRu } from '@/app/_components/i18n/dictionaries/serverAdministrators.ru';
import { serverQueueRu } from '@/app/_components/i18n/dictionaries/serverQueue.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { cancelReasonResponse, readCancelReason } from '@/lib/bookingCancelReason';
import { readBookingRequestIdentity } from '@/lib/bookingRequestHttp';
import { runMarkAttendance } from '@/lib/markAttendanceService';
import { confirmBookingError } from '@/lib/mobileManagerHttpService';
import { enqueueStoredBookingNotification } from '@/lib/notifyBookingService';
import { checkRateLimit, rateLimitDeniedResponse } from '@/lib/rateLimit';
import { getRouteParamUuid } from '@/lib/routeParams';
import { validateQuery, validateRequest } from '@/lib/validation/apiValidation';
import { uuidSchema } from '@/lib/validation/schemas';
import { readCallNextBody } from '@/lib/walkInQueue/callNextBody';
import { scheduleQueueNotification } from '@/lib/walkInQueue/queueNotifyNow';
import { administratorQueueAddSchema, receptionQueueQuerySchema } from '@/lib/walkInQueue/walkInQueueSchemas';
import { callNextInQueue, commandPayload, commandQueueEntry, joinQueue, readStaffQueue, type QueueAction, type QueueCommandResult } from '@/lib/walkInQueue/walkInQueueService';

/**
 * The commands of the administrator's cabinet (docs/ADMINISTRATOR.md). access.ts finds the branch, the SQL command checks it again
 * under its lock. Answers are built from listed fields: the same commands tell an owner sums and whole numbers.
 * Cancelling, moving, the masters' requests and a new booking go through the shared /api/bookings routes, which admit the branch in SQL.
 */
const m = serverAdministratorsRu;

/** POST /api/administrator/bookings/[id]/confirm */
export async function runAdministratorConfirmHttp(req: Request, context: unknown): Promise<NextResponse> {
    const actor = await requireAdministratorOfBooking(req, 'AdministratorConfirm', context);
    if (actor instanceof NextResponse) return actor;
    const { id, status } = actor.booking;
    if (status === 'confirmed') return createSuccessResponse({ confirmed: true });
    // As the caller: confirm_booking checks has_branch_admin and writes the author into the history.
    const { error } = await actor.session.rpc('confirm_booking', { p_booking_id: id });
    if (error) return confirmBookingError(error);
    // The trigger of the change already queued the message; this repeat is idempotent and its failure changes nothing.
    await enqueueStoredBookingNotification(actor.admin, id, 'confirm').catch(() => undefined);
    return createSuccessResponse({ confirmed: true });
}

export const attendanceSchema = z.object({ attended: z.boolean() }).strict();

/** POST /api/administrator/bookings/[id]/attendance: «Пришёл» / «Не пришёл». The answer is the status alone. */
export async function runAdministratorAttendanceHttp(req: Request, context: unknown): Promise<NextResponse> {
    const actor = await requireAdministratorOfBooking(req, 'AdministratorAttendance', context);
    if (actor instanceof NextResponse) return actor;
    const body = await validateRequest(req, attendanceSchema);
    if (!body.success) return body.response;
    const result = await runMarkAttendance({
        admin: actor.admin, bookingId: actor.booking.id, bizId: actor.branch.bizId, actorId: actor.userId, attended: body.data.attended,
    });
    if (!result.ok) return createErrorResponse(result.errorType, result.message, undefined, result.statusCode);
    return createSuccessResponse({ status: result.payload.status });
}

/** POST /api/administrator/bookings/[id]/phone: one number, written into the owner's log; 50 different bookings a day. */
export async function runAdministratorPhoneHttp(req: Request, context: unknown): Promise<NextResponse> {
    const actor = await requireAdministratorOfBooking(req, 'AdministratorPhone', context);
    if (actor instanceof NextResponse) return actor;
    const { data, error } = await actor.admin.rpc('administrator_client_phone', { p_booking: actor.booking.id, p_actor: actor.userId });
    if (error) {
        if (error.message === 'ADMINISTRATOR_PHONE_LIMIT') return createErrorResponse('phone_limit', m['server.administrators.phoneLimit'], undefined, 429);
        if (error.message === 'BOOKING_NOT_FOUND') return administratorBookingNotFound();
        throw error;
    }
    if (!data) return createErrorResponse('not_found', m['server.administrators.phoneMissing'], undefined, 404);
    return createSuccessResponse({ phone: data });
}

const clientAddSchema = z.object({
    branch_id: uuidSchema, name: z.string().trim().min(1).max(CLIENT_IMPORT_NAME_MAX), phone: z.string().trim().min(1).max(60),
}).strict();

/**
 * POST /api/administrator/clients: one client into the salon's list, by name and phone. The answer is what came of it (added, existing, team):
 * a known client is neither named nor opened. 200 attempts a day (administrator_add_client). Names and phones are never logged.
 */
export async function runAdministratorClientAddHttp(req: Request): Promise<NextResponse> {
    const body = await validateRequest(req, clientAddSchema);
    if (!body.success) return body.response;
    const actor = await requireAdministratorOfBranch(req, 'AdministratorClientAdd', body.data.branch_id);
    if (actor instanceof NextResponse) return actor;
    const { data, error } = await actor.admin.rpc('administrator_add_client', {
        p_branch: actor.branch.id, p_actor: actor.userId, p_name: body.data.name, p_phone: body.data.phone,
    });
    if (!error) return createSuccessResponse({ result: data });
    switch (error.message) {
        case 'ADMINISTRATOR_FORBIDDEN': return administratorForbidden();
        case 'ADMINISTRATOR_CLIENT_INVALID': return createErrorResponse('validation', m['server.administrators.clientInvalid'], undefined, 400);
        case 'ADMINISTRATOR_CLIENT_LIMIT': return createErrorResponse('client_limit', m['server.administrators.clientLimit'], undefined, 429);
        case 'CLIENT_IMPORT_LIMIT': return createErrorResponse('clients_full', m['server.administrators.clientsFull'], undefined, 409);
        default: throw error;
    }
}

// ---------------------------------------------------------------- the live queue

type Fields = Record<string, unknown>;
const record = (value: unknown): Fields | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : null;
const pick = (row: Fields, keys: readonly string[]): Fields => Object.fromEntries(keys.filter((key) => key in row).map((key) => [key, row[key]]));

const ENTRY = ['id', 'status', 'booking_id', 'staff_id', 'start_at', 'end_at', 'eta_start', 'position', 'joined_at', 'called_at', 'serving_at', 'origin', 'client_name',
    'closed_at', 'call_count', 'fits_today', 'delay_min', 'booked_ahead', 'return_until', 'booking_status', 'gets_messages'] as const;
/** The same client by time later today: when and to whom, without the booking, which may be of another branch. */
const LATER = ['start_at', 'staff_name'] as const;
const SERVICE = ['id', 'name_ru', 'name_ky', 'name_en', 'duration_min'] as const;
const STAFF = ['staff_id', 'name', 'working_today', 'shift', 'accepts', 'delay_min', 'day_end'] as const;
/** A booking by time around the queue. */
const BY_TIME = ['id', 'start_at', 'end_at', 'status', 'client_name'] as const;
const CONFLICT = ['booking_id', 'start_at', 'end_at', 'status', 'walk_in', 'client_name', 'kind'] as const;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

/** A ticket without the client's account and with the number masked. */
export function deskEntry(value: unknown): Fields {
    const row = record(value) ?? {};
    return {
        ...pick(row, ENTRY),
        later_booking: record(row.later_booking) ? pick(record(row.later_booking) ?? {}, LATER) : null,
        client_phone_masked: maskClientPhone(typeof row.client_phone === 'string' ? row.client_phone : null),
        services: list(row.services).map((item) => pick(record(item) ?? {}, SERVICE)),
    };
}

/** The board of walk_in_staff_queue for an administrator. */
export function deskQueueBoard(data: Fields): Fields {
    return {
        queue_day: data.queue_day, settings: data.settings,
        staff: list(data.staff).map((item) => {
            const row = record(item) ?? {};
            return {
                ...pick(row, STAFF), bookings: list(row.bookings).map((booking) => pick(record(booking) ?? {}, BY_TIME)),
                recent: list(row.recent).map(deskEntry), entries: list(row.entries).map(deskEntry),
            };
        }),
    };
}

export function queueCommandAnswer(result: QueueCommandResult) {
    scheduleQueueNotification(result.notifyEventId);
    return createSuccessResponse({ ...commandPayload(result), entry: deskEntry(result.entry), conflict: result.conflict ? pick(result.conflict, CONFLICT) : null });
}

/** The answer to a place taken at the desk; the master hears of it at once. */
export function queueAddAnswer(result: Awaited<ReturnType<typeof joinQueue>>) {
    if (!result.ok) return result.response;
    scheduleQueueNotification(result.notifyEventId);
    return createSuccessResponse({ entry: deskEntry(result.data.entry), replayed: result.data.replayed });
}

export const queueNotFound = () => createErrorResponse('not_found', serverQueueRu['server.queue.notFound'], undefined, 404);

/** GET /api/administrator/queue?branch_id= */
export async function runAdministratorQueueHttp(req: Request): Promise<NextResponse> {
    const scope = 'AdministratorQueue';
    const query = validateQuery(new URL(req.url), receptionQueueQuerySchema);
    if (!query.success) return query.response;
    const actor = await requireAdministratorOfBranch(req, scope, query.data.branch_id);
    if (actor instanceof NextResponse) return actor;
    const result = await readStaffQueue(actor.admin, { bizId: actor.branch.bizId, branchId: actor.branch.id, staffId: null, actorId: actor.userId, as: 'reception' }, scope);
    return result.ok ? createSuccessResponse(deskQueueBoard(result.data)) : result.response;
}

/** POST /api/administrator/queue: a guest of the salon, by name and phone or nobody; the client list is not searched here. */
export async function runAdministratorQueueAddHttp(req: Request): Promise<NextResponse> {
    const scope = 'AdministratorQueueAdd';
    const identity = readBookingRequestIdentity(req, false);
    if (identity instanceof NextResponse) return identity;
    const body = await validateRequest(req, administratorQueueAddSchema);
    if (!body.success) return body.response;
    const actor = await requireAdministratorOfBranch(req, scope, body.data.branch_id);
    if (actor instanceof NextResponse) return actor;
    const budget = await checkRateLimit(req, { maxRequests: 30, windowMs: 10 * 60_000, identifier: actor.userId }, '/api/administrator/queue');
    if (!budget.success) return rateLimitDeniedResponse(budget);
    const result = await joinQueue(actor.admin, {
        requestId: identity.requestId, actorId: actor.userId, origin: 'reception',
        payload: {
            biz_id: actor.branch.bizId, branch_id: actor.branch.id, staff_id: body.data.staff_id, service_ids: body.data.service_ids,
            client_id: null, client_name: body.data.client_name ?? null, client_phone: body.data.client_phone ?? null,
        },
    }, scope, () => actor.branch.timeZone);
    return queueAddAnswer(result);
}

export const QUEUE_ACTIONS = ['call', 'start', 'done', 'skip', 'remove', 'return'] as const satisfies readonly QueueAction[];

/** POST /api/administrator/queue/[id]/[action] */
export async function runAdministratorQueueActionHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = 'AdministratorQueueAction';
    const entryId = await getRouteParamUuid(context, 'id');
    const { action } = await (context as { params: Promise<{ action?: string }> }).params;
    const known = QUEUE_ACTIONS.find((item) => item === action);
    if (!known) return queueNotFound();
    const actor = await requireAdministrator(req, scope);
    if (actor instanceof NextResponse) return actor;
    const { data, error } = await actor.admin.from('walk_in_queue_entries').select('branch_id').eq('id', entryId).maybeSingle();
    if (error) throw error;
    if (!data || !actor.branches.some(({ id }) => id === data.branch_id)) return queueNotFound();
    const body = known === 'remove' ? await readCancelReason(req) : { ok: true as const, reason: null };
    if (!body.ok) return cancelReasonResponse('invalid');
    if (known === 'remove' && !body.reason) return cancelReasonResponse('required');
    const result = await commandQueueEntry(actor.admin, { entryId, action: known, actorId: actor.userId, as: 'reception', reason: body.reason }, scope);
    return result.ok ? queueCommandAnswer(result.data) : result.response;
}

/**
 * POST /api/administrator/queue/staff/[staffId]/call-next. A master may work today in another branch than their card says, and
 * only the command knows which: here the business must be one of the administrator's, walk_in_call_next refuses another branch.
 */
export async function runAdministratorQueueCallNextHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = 'AdministratorQueueCallNext';
    const staffId = await getRouteParamUuid(context, 'staffId');
    const actor = await requireAdministrator(req, scope);
    if (actor instanceof NextResponse) return actor;
    const { data, error } = await actor.admin.from('staff').select('biz_id').eq('id', staffId).maybeSingle();
    if (error) throw error;
    if (!data || !actor.branches.some(({ bizId }) => bizId === data.biz_id)) return queueNotFound();
    const body = await readCallNextBody(req);
    if (body instanceof NextResponse) return body;
    const result = await callNextInQueue(actor.admin, { staffId, actorId: actor.userId, as: 'reception', ...body }, scope);
    return result.ok ? queueCommandAnswer(result.data) : result.response;
}
