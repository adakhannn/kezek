import 'server-only';

import { NextResponse } from 'next/server';
import { z } from 'zod';

import { deskRoute, type Desk } from './access';
import { refusal } from './refusals';
import type { ReceptionBookingCard } from './screenTypes';

import { serverAdministratorsRu } from '@/app/_components/i18n/dictionaries/serverAdministrators.ru';
import { serverReceptionRu } from '@/app/_components/i18n/dictionaries/serverReception.ru';
import { administratorBookingNotFound } from '@/lib/administrator/access';
import { readDeskBooking, readDeskDay, readDeskOptions } from '@/lib/administrator/desk';
import { shiftDay } from '@/lib/administrator/deskDay';
import { attendanceSchema, deskEntry, deskQueueBoard, QUEUE_ACTIONS, queueCommandAnswer, queueNotFound } from '@/lib/administrator/deskHttp';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { cancelReasonResponse, readCancelReason } from '@/lib/bookingCancelReason';
import { cancelByBusiness } from '@/lib/bookingCancelRouteService';
import { invalidMoveRequest, isDay, runMove } from '@/lib/bookingMoveHttpService';
import { readBookingMoveOptions } from '@/lib/bookingMoveService';
import { readBookingRequestIdentity } from '@/lib/bookingRequestHttp';
import { createInternalBookingRequest, type BookingRequestSupabasePort } from '@/lib/bookingRequestService';
import { runMarkAttendance } from '@/lib/markAttendanceService';
import { getRouteParamUuid } from '@/lib/routeParams';
import { readSectionRows, sectionOff } from '@/lib/sections/businessSections';
import { todayStringInTz } from '@/lib/time';
import { validateQuery, validateRequest } from '@/lib/validation/apiValidation';
import { isoDateTimeSchema, uuidSchema } from '@/lib/validation/schemas';
import { readCallNextBody } from '@/lib/walkInQueue/callNextBody';
import { administratorQueueAddSchema } from '@/lib/walkInQueue/walkInQueueSchemas';
import { callNextInQueue, commandQueueEntry, joinQueue, readStaffQueue } from '@/lib/walkInQueue/walkInQueueService';

/**
 * The work of the open desk (docs/RECEPTION_DESK.md): the administrator's reads and commands, with the branch of the laptop and the person of the PIN.
 * `desk.db` sends every command through desk_command, which checks all of it again; a read shows the days of the desk and no sums.
 */
const bookings = '/api/reception/bookings';
const badDay = () => refusal({ message: 'DESK_DAY' });

/** The days the desk shows: a week back, 60 days ahead. The commands refuse the rest by themselves. */
function inWindow(desk: Desk, day: string): boolean {
    const today = todayStringInTz(desk.branch.timeZone);
    return isDay(day) && day >= shiftDay(today, -7) && day <= shiftDay(today, 60);
}

/** GET /api/reception/bookings?day= */
export const runDeskBookings = (req: Request) => deskRoute(req, 'ReceptionBookings', bookings, async (desk) => {
    const day = new URL(req.url).searchParams.get('day') ?? '';
    if (!inWindow(desk, day)) return badDay();
    // Whoever stands at the counter sees the list: the clients' wishes are only on the booking itself.
    const list = (await readDeskDay(desk.db, desk.branch, day)).map((booking) => ({ ...booking, client_note: null }));
    return createSuccessResponse({ day, bookings: list });
});

/** GET /api/reception/bookings/[id]. The master's requests and unconfirmed bookings are decided under an account, not here. */
export const runDeskBooking = (req: Request, context: unknown) => deskRoute(req, 'ReceptionBooking', `${bookings}/[id]`, async ({ db, branch, userId }) => {
    const booking = await readDeskBooking(db, [branch], await getRouteParamUuid(context, 'id'), userId);
    if (!booking) return administratorBookingNotFound();
    // A master's own visit, with money on, is finished in the master's shift, where its sum is written (mark_booking_attendance_command).
    const inShift = booking.can_attend && !booking.can_no_show && !sectionOff(await readSectionRows(db, branch.bizId), 'finance');
    return createSuccessResponse({ ...booking, can_confirm: false, can_attend: booking.can_attend && !inShift, in_shift: inShift } satisfies ReceptionBookingCard);
});

/** GET /api/reception/options: services without prices and who performs them. */
export const runDeskOptions = (req: Request) => deskRoute(req, 'ReceptionOptions', '/api/reception/options', async ({ db, branch }) =>
    createSuccessResponse(await readDeskOptions(db, branch)));

const slotsSchema = z.object({ day: z.string().refine(isDay), service_id: uuidSchema, staff_id: uuidSchema }).strict();

/** GET /api/reception/slots?day=&service_id=&staff_id= */
export const runDeskSlots = (req: Request) => deskRoute(req, 'ReceptionSlots', '/api/reception/slots', async ({ db, branch }) => {
    const query = validateQuery(new URL(req.url), slotsSchema);
    if (!query.success) return query.response;
    const { data, error } = await db.rpc('get_free_slots_service_day_v2', {
        p_biz_id: branch.bizId, p_service_id: query.data.service_id, p_day: query.data.day, p_per_staff: 400, p_step_min: 15, p_staff_id: query.data.staff_id,
    });
    if (error) return refusal(error);
    return createSuccessResponse({ slots: data });
});

const newBookingSchema = z.object({
    service_id: uuidSchema, staff_id: uuidSchema, start_at: isoDateTimeSchema,
    client_name: z.string().trim().max(100).nullable().default(null), client_phone: z.string().trim().max(32).nullable().default(null),
}).strict().refine((body) => Boolean(body.client_name || body.client_phone), { path: ['client_name'] });

/** POST /api/reception/bookings: one service, a client by name or phone. Nobody's account is looked up at the desk. */
export const runDeskNewBooking = (req: Request) => deskRoute(req, 'ReceptionNewBooking', bookings, async ({ db, branch, userId }) => {
    const identity = readBookingRequestIdentity(req, false);
    if (identity instanceof NextResponse) return identity;
    const body = await validateRequest(req, newBookingSchema);
    if (!body.success) return body.response;
    const { data: service, error } = await db.from('services').select('duration_min').eq('id', body.data.service_id).eq('branch_id', branch.id).eq('active', true).maybeSingle();
    if (error) throw error;
    if (!service?.duration_min) return createErrorResponse('validation', serverReceptionRu['server.reception.serviceGone'], undefined, 400);
    const result = await createInternalBookingRequest(db as unknown as BookingRequestSupabasePort, identity, {
        mode: 'simple', biz_id: branch.bizId, branch_id: branch.id, duration_min: service.duration_min, client_id: null, ...body.data,
    }, userId);
    return result instanceof Response ? result : createSuccessResponse({ booking_id: result.bookingId });
});

/** POST /api/reception/bookings/[id]/cancel: always with a reason, which the client hears. */
export const runDeskCancel = (req: Request, context: unknown) => deskRoute(req, 'ReceptionCancel', `${bookings}/[id]/cancel`, async ({ db, branch, userId }) => {
    const bookingId = await getRouteParamUuid(context, 'id');
    const body = await readCancelReason(req);
    if (!body.ok) return cancelReasonResponse('invalid');
    const result = await cancelByBusiness({ bookingId, bizId: branch.bizId, actorId: userId, reason: body.reason, reasonRequired: true, db });
    return result.ok ? createSuccessResponse({ cancelled: true }) : createErrorResponse(result.error, result.message, undefined, result.status);
});

/** GET /api/reception/bookings/[id]/move?day=. The client's number is opened on the card, where it is counted, also for the owner. */
export const runDeskMoveOptions = (req: Request, context: unknown) => deskRoute(req, 'ReceptionMoveOptions', `${bookings}/[id]/move`, async ({ db, userId }) => {
    const day = new URL(req.url).searchParams.get('day') ?? '';
    if (!isDay(day)) return invalidMoveRequest();
    const result = await readBookingMoveOptions(db, await getRouteParamUuid(context, 'id'), userId, day);
    return result.ok ? createSuccessResponse({ ...result.options, client_phone: null }) : createErrorResponse(result.error, result.message, undefined, result.status);
});

/** POST /api/reception/bookings/[id]/move */
export const runDeskMove = (req: Request, context: unknown) => deskRoute(req, 'ReceptionMove', `${bookings}/[id]/move`, async ({ db, userId }) =>
    runMove(req, db, await getRouteParamUuid(context, 'id'), userId));

/** POST /api/reception/bookings/[id]/attendance: «Пришёл» / «Не пришёл». The answer is the status alone. */
export const runDeskAttendance = (req: Request, context: unknown) => deskRoute(req, 'ReceptionAttendance', `${bookings}/[id]/attendance`, async ({ db, branch, userId }) => {
    const bookingId = await getRouteParamUuid(context, 'id');
    const body = await validateRequest(req, attendanceSchema);
    if (!body.success) return body.response;
    const result = await runMarkAttendance({ admin: db, bookingId, bizId: branch.bizId, actorId: userId, attended: body.data.attended });
    return result.ok ? createSuccessResponse({ status: result.payload.status }) : createErrorResponse(result.errorType, result.message, undefined, result.statusCode);
});

/** POST /api/reception/bookings/[id]/phone: one number, in the same log and limit as an administrator's. */
export const runDeskPhone = (req: Request, context: unknown) => deskRoute(req, 'ReceptionPhone', `${bookings}/[id]/phone`, async ({ db, userId }) => {
    const bookingId = await getRouteParamUuid(context, 'id');
    const { data, error } = await (db.rpc as unknown as (name: string, args: object) => PromiseLike<{ data: { phone: string | null } | null; error: { message: string; code?: string } | null }>)(
        'client_phone', { p_booking_id: bookingId, p_actor_id: userId });
    if (error) {
        if (error.message === 'ADMINISTRATOR_PHONE_LIMIT') return createErrorResponse('phone_limit', serverAdministratorsRu['server.administrators.phoneLimit'], undefined, 429);
        return error.message === 'BOOKING_NOT_FOUND' ? administratorBookingNotFound() : refusal(error);
    }
    return data?.phone ? createSuccessResponse({ phone: data.phone }) : createErrorResponse('not_found', serverAdministratorsRu['server.administrators.phoneMissing'], undefined, 404);
});

// ---------------------------------------------------------------- the live queue
const queue = '/api/reception/queue';

/** GET /api/reception/queue */
export const runDeskQueue = (req: Request) => deskRoute(req, 'ReceptionQueue', queue, async ({ db, branch, userId }) => {
    const result = await readStaffQueue(db, { bizId: branch.bizId, branchId: branch.id, staffId: null, actorId: userId, as: 'reception' }, 'ReceptionQueue');
    return result.ok ? createSuccessResponse(deskQueueBoard(result.data)) : result.response;
});

const queueAddSchema = administratorQueueAddSchema.omit({ branch_id: true });

/** POST /api/reception/queue */
export const runDeskQueueAdd = (req: Request) => deskRoute(req, 'ReceptionQueueAdd', queue, async ({ db, branch, userId }) => {
    const identity = readBookingRequestIdentity(req, false);
    if (identity instanceof NextResponse) return identity;
    const body = await validateRequest(req, queueAddSchema);
    if (!body.success) return body.response;
    const result = await joinQueue(db, {
        requestId: identity.requestId, actorId: userId, origin: 'reception',
        payload: {
            biz_id: branch.bizId, branch_id: branch.id, staff_id: body.data.staff_id, service_ids: body.data.service_ids,
            client_id: null, client_name: body.data.client_name ?? null, client_phone: body.data.client_phone ?? null,
        },
    }, 'ReceptionQueueAdd');
    return result.ok ? createSuccessResponse({ entry: deskEntry(result.data.entry), replayed: result.data.replayed }) : result.response;
});

/** POST /api/reception/queue/[id]/[action] */
export const runDeskQueueAction = (req: Request, context: unknown) => deskRoute(req, 'ReceptionQueueAction', `${queue}/[id]/[action]`, async ({ db, userId }) => {
    const entryId = await getRouteParamUuid(context, 'id');
    const { action } = await (context as { params: Promise<{ action?: string }> }).params;
    const known = QUEUE_ACTIONS.find((item) => item === action);
    if (!known) return queueNotFound();
    const body = known === 'remove' ? await readCancelReason(req) : { ok: true as const, reason: null };
    if (!body.ok) return cancelReasonResponse('invalid');
    if (known === 'remove' && !body.reason) return cancelReasonResponse('required');
    const result = await commandQueueEntry(db, { entryId, action: known, actorId: userId, as: 'reception', reason: body.reason }, 'ReceptionQueueAction');
    return result.ok ? queueCommandAnswer(result.data) : result.response;
});

/** POST /api/reception/queue/staff/[staffId]/call-next */
export const runDeskQueueCallNext = (req: Request, context: unknown) => deskRoute(req, 'ReceptionQueueCallNext', `${queue}/staff/[staffId]/call-next`, async ({ db, userId }) => {
    const staffId = await getRouteParamUuid(context, 'staffId');
    const body = await readCallNextBody(req);
    if (body instanceof NextResponse) return body;
    const result = await callNextInQueue(db, { staffId, actorId: userId, as: 'reception', ...body }, 'ReceptionQueueCallNext');
    return result.ok ? queueCommandAnswer(result.data) : result.response;
});
