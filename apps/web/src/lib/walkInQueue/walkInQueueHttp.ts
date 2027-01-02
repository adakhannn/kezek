import { NextResponse } from 'next/server';

import { readCallNextBody } from './callNextBody';
import { scheduleQueueNotification } from './queueNotifyNow';
import { readQueueAvailability } from './walkInQueueAvailability';
import {
    queueAvailabilityQuerySchema,
    queueJoinSchema,
    queuePreviewQuerySchema,
    receptionQueueAddSchema,
    receptionQueueQuerySchema,
    staffQueueAddSchema,
    staffQueueTakeSchema,
    visitClaimSchema,
} from './walkInQueueSchemas';
import {
    callNextInQueue,
    claimVisit,
    commandPayload,
    commandQueueEntry,
    issueVisitLink,
    joinQueue,
    previewQueue,
    readClientEntries,
    readStaffQueue,
    sayClientIsHere,
    takeClient,
    type QueueAction,
    type QueueCommandResult,
} from './walkInQueueService';

import { serverQueueRu } from '@/app/_components/i18n/dictionaries/serverQueue.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { cancelReasonResponse, readCancelReason } from '@/lib/bookingCancelReason';
import { readBookingRequestIdentity } from '@/lib/bookingRequestHttp';
import { managerAccessToBusiness } from '@/lib/businessManagerAccess';
import { loadBusinessTimeZone } from '@/lib/businessTimeZone';
import { getSiteOrigin } from '@/lib/env';
import { logError } from '@/lib/log';
import { checkRateLimit, RateLimitConfigs, rateLimitDeniedResponse } from '@/lib/rateLimit';
import { hasBearerAuthorization, resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { createReviewToken, hashReviewToken } from '@/lib/reviewRequests/reviewToken';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';
import { validateQuery, validateRequest } from '@/lib/validation/apiValidation';

/**
 * HTTP boundary of the walk-in queue (docs/WALK_IN_QUEUE.md §10). Client routes take the website cookie or
 * the app's Bearer token; reception routes the current business of the cabinet (cookie) or, in the app, the
 * business of the branch/ticket/master with managerAccessToBusiness (like mark-attendance); master routes
 * getStaffContextForRequest. The SQL commands check the actor again; every answer is { ok, data | error }.
 */

const m = serverQueueRu;
type Admin = ReturnType<typeof getServiceClient>;

/** «Встать в очередь»: 5 attempts in 10 minutes per account (not per address: a salon shares one Wi-Fi). */
const JOIN_LIMIT = { maxRequests: 5, windowMs: 10 * 60_000 };
/** A ticket added at the desk (reception or master): 30 in 10 minutes per account, enough for a busy salon. */
const DESK_ADD_LIMIT = { maxRequests: 30, windowMs: 10 * 60_000 };

const notFound = () => createErrorResponse('not_found', m['server.queue.notFound'], undefined, 404);
const branchNotFound = () => createErrorResponse('not_found', m['server.queue.branchNotFound'], undefined, 404);
const forbidden = () => createErrorResponse('forbidden', m['server.queue.forbidden'], undefined, 403);
const failed = () => createErrorResponse('internal', m['server.queue.failed'], undefined, 500);

async function activeBranchBiz(admin: Admin, branchId: string): Promise<string | null | 'error'> {
    const { data, error } = await admin.from('branches').select('biz_id').eq('id', branchId).eq('is_active', true).maybeSingle();
    if (error) return 'error';
    return data?.biz_id ? String(data.biz_id) : null;
}

/** The answer of a command; «Мастер готов» goes out after the response (when the worker is on). */
function commandResponse(result: QueueCommandResult) {
    scheduleQueueNotification(result.notifyEventId);
    return createSuccessResponse(commandPayload(result));
}

/** The answer to a new place; the master's message goes out after it. */
function joinResponse(result: Awaited<ReturnType<typeof joinQueue>>) {
    if (!result.ok) return result.response;
    scheduleQueueNotification(result.notifyEventId);
    return createSuccessResponse(result.data);
}

// ---------------------------------------------------------------- client

async function clientAuth(req: Request, scope: string) {
    const auth = await resolveRequestAuthContext(req, scope);
    if (auth instanceof Response) return auth as NextResponse;
    return { userId: auth.user.id, origin: auth.authSource === 'bearer' ? 'client_app' as const : 'client_web' as const };
}

/**
 * GET /api/queue/availability?biz_id= — public (the salon page is public): the mode, the shift rule and the
 * masters per branch who still take people today, never clients or tickets. The join itself needs an account.
 */
export async function runQueueAvailabilityHttp(req: Request): Promise<NextResponse> {
    const scope = 'QueueAvailability';
    const query = validateQuery(new URL(req.url), queueAvailabilityQuerySchema);
    if (!query.success) return query.response;
    const result = await readQueueAvailability(getServiceClient(), query.data.biz_id, scope);
    if (result === 'error') return failed();
    if (!result) return createErrorResponse('not_found', m['server.queue.businessNotFound'], undefined, 404);
    return createSuccessResponse(result);
}

/** GET /api/queue/preview */
export async function runQueuePreviewHttp(req: Request): Promise<NextResponse> {
    const scope = 'QueuePreview';
    const auth = await clientAuth(req, scope);
    if (auth instanceof NextResponse) return auth;
    const query = validateQuery(new URL(req.url), queuePreviewQuerySchema);
    if (!query.success) return query.response;
    const budget = await checkRateLimit(req, { ...RateLimitConfigs.read, identifier: auth.userId }, '/api/queue/preview');
    if (!budget.success) return rateLimitDeniedResponse(budget);
    const admin = getServiceClient();
    const bizId = await activeBranchBiz(admin, query.data.branch_id);
    if (bizId === 'error') return failed();
    if (!bizId) return branchNotFound();
    const result = await previewQueue(admin, {
        bizId, branchId: query.data.branch_id, staffId: query.data.staff_id ?? null, serviceIds: query.data.service_id,
        actorId: auth.userId, origin: auth.origin,
    }, scope);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** POST /api/queue/join */
export async function runQueueJoinHttp(req: Request): Promise<NextResponse> {
    const scope = 'QueueJoin';
    const auth = await clientAuth(req, scope);
    if (auth instanceof NextResponse) return auth;
    const identity = readBookingRequestIdentity(req, false);
    if (identity instanceof NextResponse) return identity;
    const body = await validateRequest(req, queueJoinSchema);
    if (!body.success) return body.response;
    const budget = await checkRateLimit(req, { ...JOIN_LIMIT, identifier: auth.userId }, '/api/queue/join');
    if (!budget.success) return rateLimitDeniedResponse(budget);
    const admin = getServiceClient();
    const bizId = await activeBranchBiz(admin, body.data.branch_id);
    if (bizId === 'error') return failed();
    if (!bizId) return branchNotFound();
    const result = await joinQueue(admin, {
        requestId: identity.requestId, actorId: auth.userId, origin: auth.origin,
        payload: {
            biz_id: bizId, branch_id: body.data.branch_id, staff_id: body.data.staff_id, service_ids: body.data.service_ids,
            lat: body.data.lat ?? null, lon: body.data.lon ?? null, accuracy_m: body.data.accuracy_m ?? null,
            ...(body.data.client_phone ? { client_phone: body.data.client_phone } : {}),
        },
    }, scope);
    return joinResponse(result);
}

/** GET /api/queue/my */
export async function runQueueMyHttp(req: Request): Promise<NextResponse> {
    const scope = 'QueueMy';
    const auth = await clientAuth(req, scope);
    if (auth instanceof NextResponse) return auth;
    const result = await readClientEntries(getServiceClient(), auth.userId, scope);
    if (!result.ok) return result.response;
    return createSuccessResponse({ items: result.data });
}

/** POST /api/queue/[id]/leave */
export async function runQueueLeaveHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = 'QueueLeave';
    const entryId = await getRouteParamUuid(context, 'id');
    const auth = await clientAuth(req, scope);
    if (auth instanceof NextResponse) return auth;
    const result = await commandQueueEntry(getServiceClient(), { entryId, action: 'leave', actorId: auth.userId, as: 'client' }, scope);
    if (!result.ok) return result.response;
    return createSuccessResponse(commandPayload(result.data));
}

/** POST /api/queue/[id]/here: «Я у мастера» against «не подошёл». The owner and the master are told; the queue itself does not change. */
export async function runQueueHereHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = 'QueueHere';
    const entryId = await getRouteParamUuid(context, 'id');
    const auth = await clientAuth(req, scope);
    if (auth instanceof NextResponse) return auth;
    const result = await sayClientIsHere(getServiceClient(), entryId, auth.userId, scope);
    if (!result.ok) return result.response;
    scheduleQueueNotification(result.notifyEventId);
    return createSuccessResponse({ entry: result.entry });
}

// ---------------------------------------------------------------- reception

/** The desk client: an account (with the contact it was found by), or a name and phone, or nobody. */
function deskClientPayload(body: { client_id?: string | null; client_name?: string | null; client_phone?: string | null; client_email?: string | null }) {
    return {
        client_id: body.client_id ?? null, client_name: body.client_name ?? null, client_phone: body.client_phone ?? null,
        ...(body.client_email ? { client_email: body.client_email } : {}),
    };
}

type Target = { table: 'branches' | 'walk_in_queue_entries' | 'staff'; id: string };

async function targetBiz(admin: Admin, target: Target): Promise<string | null | 'error'> {
    const { data, error } = await admin.from(target.table).select('biz_id').eq('id', target.id).maybeSingle();
    if (error) return 'error';
    return data?.biz_id ? String(data.biz_id) : null;
}

/**
 * The reception actor and the business of the target. The website acts in its current business: a
 * target of another business is «not found». The app (Bearer) has no current business: the caller
 * must manage the target's business.
 */
export async function receptionActor(req: Request, scope: string, admin: Admin, target: Target): Promise<{ userId: string; bizId: string } | NextResponse> {
    if (hasBearerAuthorization(req)) {
        const auth = await resolveRequestAuthContext(req, scope);
        if (auth instanceof Response) return auth as NextResponse;
        const bizId = await targetBiz(admin, target);
        if (bizId === 'error') return failed();
        if (!bizId) return target.table === 'branches' ? branchNotFound() : notFound();
        if (await managerAccessToBusiness(admin, auth.user.id, bizId) !== 'manager') return forbidden();
        return { userId: auth.user.id, bizId };
    }
    const context = await getBizContextForManagers();
    const bizId = await targetBiz(admin, target);
    if (bizId === 'error') return failed();
    if (!bizId || bizId !== context.bizId) return target.table === 'branches' ? branchNotFound() : notFound();
    return { userId: context.userId, bizId };
}

/** GET /api/dashboard/queue?branch_id= */
export async function runReceptionQueueHttp(req: Request): Promise<NextResponse> {
    const scope = 'DashboardQueue';
    const query = validateQuery(new URL(req.url), receptionQueueQuerySchema);
    if (!query.success) return query.response;
    const admin = getServiceClient();
    const actor = await receptionActor(req, scope, admin, { table: 'branches', id: query.data.branch_id });
    if (actor instanceof NextResponse) return actor;
    const result = await readStaffQueue(admin, {
        bizId: actor.bizId, branchId: query.data.branch_id, staffId: null, actorId: actor.userId, as: 'reception',
    }, scope);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** POST /api/dashboard/queue */
export async function runReceptionQueueAddHttp(req: Request): Promise<NextResponse> {
    const scope = 'DashboardQueueAdd';
    const identity = readBookingRequestIdentity(req, false);
    if (identity instanceof NextResponse) return identity;
    const body = await validateRequest(req, receptionQueueAddSchema);
    if (!body.success) return body.response;
    const admin = getServiceClient();
    const actor = await receptionActor(req, scope, admin, { table: 'branches', id: body.data.branch_id });
    if (actor instanceof NextResponse) return actor;
    const budget = await checkRateLimit(req, { ...DESK_ADD_LIMIT, identifier: actor.userId }, '/api/dashboard/queue');
    if (!budget.success) return rateLimitDeniedResponse(budget);
    const result = await joinQueue(admin, {
        requestId: identity.requestId, actorId: actor.userId, origin: 'reception',
        payload: {
            biz_id: actor.bizId, branch_id: body.data.branch_id, staff_id: body.data.staff_id, service_ids: body.data.service_ids,
            ...deskClientPayload(body.data),
        },
    }, scope, () => loadBusinessTimeZone(actor.bizId, admin));
    return joinResponse(result);
}

/** POST /api/dashboard/queue/[id]/{call,start,done,skip,remove,return} */
export async function runReceptionQueueActionHttp(req: Request, context: unknown, action: Exclude<QueueAction, 'leave'>): Promise<NextResponse> {
    const scope = 'DashboardQueueAction';
    const entryId = await getRouteParamUuid(context, 'id');
    const admin = getServiceClient();
    const actor = await receptionActor(req, scope, admin, { table: 'walk_in_queue_entries', id: entryId });
    if (actor instanceof NextResponse) return actor;
    // «Убрать» cancels the client's booking, so it says why; an app of before the change sends no reason.
    const body = action === 'remove' ? await readCancelReason(req) : { ok: true as const, reason: null };
    if (!body.ok) return cancelReasonResponse('invalid');
    if (action === 'remove' && !body.reason && !hasBearerAuthorization(req)) return cancelReasonResponse('required');
    const result = await commandQueueEntry(admin, { entryId, action, actorId: actor.userId, as: 'reception', reason: body.reason }, scope);
    if (!result.ok) return result.response;
    return commandResponse(result.data);
}

/**
 * GET /api/dashboard/queue/staff/[staffId]: who is still ahead of the master today. Asked before the shift is closed: the places in the
 * queue end with it, the bookings by time stay (docs/WALK_IN_QUEUE.md §4.8).
 */
export async function runStaffDayAheadHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = 'DashboardStaffDayAhead';
    const staffId = await getRouteParamUuid(context, 'staffId');
    const admin = getServiceClient();
    const actor = await receptionActor(req, scope, admin, { table: 'staff', id: staffId });
    if (actor instanceof NextResponse) return actor;
    const { data, error } = await admin.rpc('staff_day_ahead', { p_staff: staffId });
    if (error || !data) {
        logError(scope, 'Failed to read who is ahead of a master today', { staffId, error });
        return failed();
    }
    return createSuccessResponse(data);
}

/** POST /api/dashboard/queue/staff/[staffId]/call-next */
export async function runReceptionQueueCallNextHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = 'DashboardQueueCallNext';
    const staffId = await getRouteParamUuid(context, 'staffId');
    const admin = getServiceClient();
    const actor = await receptionActor(req, scope, admin, { table: 'staff', id: staffId });
    if (actor instanceof NextResponse) return actor;
    const body = await readCallNextBody(req);
    if (body instanceof NextResponse) return body;
    const result = await callNextInQueue(admin, { staffId, actorId: actor.userId, as: 'reception', ...body }, scope);
    if (!result.ok) return result.response;
    return commandResponse(result.data);
}

// ---------------------------------------------------------------- master

/** GET /api/staff/queue */
export async function runStaffQueueHttp(req: Request): Promise<NextResponse> {
    const scope = 'StaffQueue';
    const staff = await getStaffContextForRequest(req, scope);
    const result = await readStaffQueue(getServiceClient(), {
        bizId: staff.bizId, branchId: null, staffId: staff.staffId, actorId: staff.userId, as: 'staff',
    }, scope);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** POST /api/staff/queue */
export async function runStaffQueueAddHttp(req: Request): Promise<NextResponse> {
    const scope = 'StaffQueueAdd';
    const identity = readBookingRequestIdentity(req, false);
    if (identity instanceof NextResponse) return identity;
    const body = await validateRequest(req, staffQueueAddSchema);
    if (!body.success) return body.response;
    const staff = await getStaffContextForRequest(req, scope);
    const branchId = body.data.branch_id ?? staff.branchId;
    if (!branchId) return branchNotFound();
    const budget = await checkRateLimit(req, { ...DESK_ADD_LIMIT, identifier: staff.userId }, '/api/staff/queue');
    if (!budget.success) return rateLimitDeniedResponse(budget);
    const admin = getServiceClient();
    const result = await joinQueue(admin, {
        requestId: identity.requestId, actorId: staff.userId, origin: 'staff',
        payload: {
            biz_id: staff.bizId, branch_id: branchId, staff_id: staff.staffId, service_ids: body.data.service_ids,
            ...deskClientPayload(body.data),
        },
    }, scope, () => loadBusinessTimeZone(staff.bizId, admin));
    return joinResponse(result);
}

/**
 * POST /api/staff/queue/take: «Принять клиента». Works while the live queue is off. Answers the visit (as a command does), or
 * `{ entry: null, asks }`: the same request with `confirmed` begins all the same.
 */
export async function runStaffQueueTakeHttp(req: Request): Promise<NextResponse> {
    const scope = 'StaffQueueTake';
    const identity = readBookingRequestIdentity(req, false);
    if (identity instanceof NextResponse) return identity;
    const body = await validateRequest(req, staffQueueTakeSchema);
    if (!body.success) return body.response;
    const staff = await getStaffContextForRequest(req, scope);
    const budget = await checkRateLimit(req, { ...DESK_ADD_LIMIT, identifier: staff.userId }, '/api/staff/queue/take');
    if (!budget.success) return rateLimitDeniedResponse(budget);
    const { service_ids, client_name, client_phone, confirmed } = body.data;
    const result = await takeClient(getServiceClient(), {
        requestId: identity.requestId, actorId: staff.userId, confirmed: confirmed === true,
        payload: { biz_id: staff.bizId, staff_id: staff.staffId, service_ids, client_name: client_name ?? null, client_phone: client_phone ?? null },
    }, scope);
    if (!result.ok) return result.response;
    return result.asks ? createSuccessResponse({ entry: null, asks: result.asks }) : commandResponse(result.data);
}

/** POST /api/staff/queue/[id]/visit-link: the QR by which the client keeps this visit in their own account. */
export async function runStaffVisitLinkHttp(req: Request, context: unknown): Promise<NextResponse> {
    const scope = 'StaffVisitLink';
    const entryId = await getRouteParamUuid(context, 'id');
    const staff = await getStaffContextForRequest(req, scope);
    const { token, hash } = createReviewToken();
    const result = await issueVisitLink(getServiceClient(), { entryId, actorId: staff.userId, hash }, scope);
    if (!result.ok) return result.response;
    return createSuccessResponse({ url: `${getSiteOrigin().replace(/\/+$/, '')}/v/${token}`, expiresAt: result.expiresAt });
}

/** POST /api/visit/claim: whoever scanned the QR and is signed in takes the visit. */
export async function runVisitClaimHttp(req: Request): Promise<NextResponse> {
    const scope = 'VisitClaim';
    const auth = await clientAuth(req, scope);
    if (auth instanceof NextResponse) return auth;
    const body = await validateRequest(req, visitClaimSchema);
    if (!body.success) return body.response;
    const result = await claimVisit(getServiceClient(), { hash: hashReviewToken(body.data.token), userId: auth.userId }, scope);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** POST /api/staff/queue/[id]/{call,start,done,skip,return} */
export async function runStaffQueueActionHttp(req: Request, context: unknown, action: Exclude<QueueAction, 'remove' | 'leave'>): Promise<NextResponse> {
    const scope = 'StaffQueueAction';
    const entryId = await getRouteParamUuid(context, 'id');
    const staff = await getStaffContextForRequest(req, scope);
    const result = await commandQueueEntry(getServiceClient(), { entryId, action, actorId: staff.userId, as: 'staff' }, scope);
    if (!result.ok) return result.response;
    return commandResponse(result.data);
}

/** POST /api/staff/queue/call-next */
export async function runStaffQueueCallNextHttp(req: Request): Promise<NextResponse> {
    const scope = 'StaffQueueCallNext';
    const staff = await getStaffContextForRequest(req, scope);
    const body = await readCallNextBody(req);
    if (body instanceof NextResponse) return body;
    const result = await callNextInQueue(getServiceClient(), { staffId: staff.staffId, actorId: staff.userId, as: 'staff', ...body }, scope);
    if (!result.ok) return result.response;
    return commandResponse(result.data);
}
