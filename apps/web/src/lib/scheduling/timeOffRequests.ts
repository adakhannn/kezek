import { timeOffRequestProblem, timeOffRequestStatus, TIME_OFF_REQUEST_TEXT_MAX, type TimeOffRequest } from '@shared-client/timeOffRequests';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { formatInTimeZone } from 'date-fns-tz';
import type { NextResponse } from 'next/server';
import { z } from 'zod';

import { explicitSchedulingEnabled } from './config';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { createErrorResponse, createSuccessResponse, featureDisabledResponse } from '@/lib/apiErrorHandler';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { dayOffRaisedResponse, dayOffRefusalResponse, type DayOffDb } from '@/lib/dayOff/dayOffService';
import { logError } from '@/lib/log';
import { scheduleDayOffNotifications } from '@/lib/notifications/dayOffNotificationOutbox';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * «Попросить выходной» (step 9, migration 20261231360000): the master's requests (/api/staff/me/time-off-requests) and the owner's
 * answers (/api/dashboard/schedule/time-off-requests). The commands are service-only SQL functions that check the actor again: only the
 * master of the card asks and withdraws, only the owner (schedule_actor_can_manage) decides. An approval is create_staff_absence with
 * every check it has; its refusals keep their answers (409 conflict with the bookings, «Закрыть и решить позже» through
 * `closeWithBookings`, the day-off group rule through `confirmOverRule`) and leave the request pending. Every command that queued a
 * notice sends it right after the answer (scheduleDayOffNotifications); the booking cron retries the rest.
 */

const m = serverStaffRu;
type Failure = readonly [code: string, message: string, status: number];

const RAISED: Readonly<Record<string, Failure>> = {
    TIME_OFF_REQUEST_INVALID: ['validation', m['server.staff.timeOffRequestInvalid'], 400],
    TIME_OFF_REQUEST_FORBIDDEN: ['forbidden', m['server.staff.timeOffRequestForbidden'], 403],
    TIME_OFF_REQUEST_NOT_FOUND: ['not_found', m['server.staff.timeOffRequestNotFound'], 404],
    TIME_OFF_REQUEST_OVERLAP: ['time_off_request_overlap', m['server.staff.timeOffRequestOverlap'], 409],
    TIME_OFF_REQUEST_ALREADY_OFF: ['time_off_request_already_off', m['server.staff.timeOffRequestAlreadyOff'], 409],
    TIME_OFF_REQUEST_LIMIT: ['time_off_request_limit', m['server.staff.timeOffRequestLimit'], 409],
    TIME_OFF_REQUEST_DECIDED: ['time_off_request_decided', m['server.staff.timeOffRequestDecided'], 409],
    TIME_OFF_REQUEST_PAST: ['time_off_request_past', m['server.staff.timeOffRequestPast'], 409],
};

const MISSING = new Set(['PGRST202', '42883', '42P01', 'PGRST205']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = z.string().max(TIME_OFF_REQUEST_TEXT_MAX).nullable().optional();
const askSchema = z.object({ from: day, to: day, comment: text }).strict();
const decideSchema = z.object({
    decision: z.enum(['approve', 'decline']),
    note: text,
    closeWithBookings: z.boolean().optional(),
    confirmOverRule: z.boolean().optional(),
}).strict();

const COLUMNS = 'id,staff_id,date_from,date_to,comment,status,created_at,decided_at,decision_note';

type Row = {
    id: string; staff_id: string; date_from: string; date_to: string; comment: string | null; status: string;
    created_at: string; decided_at: string | null; decision_note: string | null;
};

function fail([code, message, status]: Failure): NextResponse {
    return createErrorResponse(code, message, undefined, status);
}

const invalid = () => fail(RAISED.TIME_OFF_REQUEST_INVALID);
const failed = () => createErrorResponse('internal', m['server.staff.timeOffRequestFailed'], undefined, 500);
const unavailable = () => featureDisabledResponse(m['server.staff.schedulingDisabled']);

/** A row of the table as the API answers it, with the status of `today` (a pending request whose days passed is expired). */
export function mapTimeOffRequest(row: Row, today: string, names?: Map<string, string>): TimeOffRequest {
    return {
        id: row.id,
        staffId: row.staff_id,
        staffName: names?.get(row.staff_id) ?? null,
        from: row.date_from,
        to: row.date_to,
        comment: row.comment,
        status: timeOffRequestStatus(row.status, row.date_to, today),
        createdAt: row.created_at,
        decidedAt: row.decided_at,
        note: row.decision_note,
    };
}

async function readBody<T extends z.ZodTypeAny>(req: Request, schema: T): Promise<z.infer<T> | null> {
    try {
        const raw = await req.text();
        const parsed = schema.safeParse(raw.trim() ? JSON.parse(raw) : {});
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}

async function businessToday(service: ReturnType<typeof getServiceClient>, bizId: string): Promise<{ today: string; zone: string }> {
    const { data, error } = await service.from('businesses').select('tz').eq('id', bizId).single();
    if (error) throw error;
    const zone = resolveBusinessTimeZone((data as { tz?: string | null } | null)?.tz);
    return { today: formatInTimeZone(new Date(), zone, 'yyyy-MM-dd'), zone };
}

type Call = { ok: true; data: unknown } | { ok: false; response: NextResponse };

/** Runs one command; its own refusals first, then the answers of create_staff_absence (bookings, overlaps, the day-off rule). */
async function command(name: string, args: Record<string, unknown>, context: { scope: string; zone: string; absence?: { actorId: string; bizId: string } }): Promise<Call> {
    const db = getServiceClient() as unknown as DayOffDb;
    let result: Awaited<ReturnType<DayOffDb['rpc']>>;
    try {
        result = await db.rpc(name, args);
    } catch (error) {
        logError(context.scope, 'Time-off request command could not be sent', { rpc: name, error: error instanceof Error ? error.name : 'unknown' });
        return { ok: false, response: failed() };
    }
    const { data, error } = result;
    if (error) {
        const known = RAISED[error.message];
        if (known) return { ok: false, response: fail(known) };
        if (error.code && MISSING.has(error.code)) return { ok: false, response: unavailable() };
        return { ok: false, response: await dayOffRaisedResponse(error, { scope: context.scope, absence: context.absence }) };
    }
    if (data && typeof data === 'object' && !Array.isArray(data) && (data as { ok?: unknown }).ok === false) {
        return { ok: false, response: await dayOffRefusalResponse(data as Record<string, unknown>, { scope: context.scope, timeZone: async () => context.zone }) };
    }
    return { ok: true, data };
}

async function staffNames(service: ReturnType<typeof getServiceClient>, bizId: string, ids: string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    if (!ids.length) return names;
    const { data, error } = await service.from('staff').select('id,full_name').eq('biz_id', bizId).in('id', [...new Set(ids)]);
    if (error) throw error;
    for (const row of (data ?? []) as Array<{ id: string; full_name: string | null }>) names.set(row.id, row.full_name ?? '');
    return names;
}

/** A read of the table that fails because the migration is not in this database answers 503, as the other schedule features do. */
function readFailure(error: { code?: string } | null, scope: string): NextResponse | null {
    if (!error) return null;
    if (error.code && MISSING.has(error.code)) return unavailable();
    logError(scope, 'Time-off requests could not be read', { sqlState: error.code ?? null });
    return failed();
}

/** GET /api/staff/me/time-off-requests: the master's requests, the pending ones and the last 30 days of answers, newest first. */
export async function staffTimeOffRequestsListHttp(req: Request): Promise<NextResponse> {
    const scope = 'StaffTimeOffRequests';
    if (!explicitSchedulingEnabled()) return unavailable();
    const staff = await getStaffContextForRequest(req, scope);
    const service = getServiceClient();
    const { today } = await businessToday(service, staff.bizId);
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const { data, error } = await service.from('staff_time_off_requests').select(COLUMNS)
        .eq('biz_id', staff.bizId).eq('staff_id', staff.staffId)
        .or(`status.eq.pending,created_at.gte.${since}`)
        .order('created_at', { ascending: false }).limit(50);
    const refused = readFailure(error, scope);
    if (refused) return refused;
    return createSuccessResponse({ today, items: ((data ?? []) as unknown as Row[]).map((row) => mapTimeOffRequest(row, today)) });
}

/** POST /api/staff/me/time-off-requests {from, to, comment?}: the master asks; the owner is told. */
export async function staffTimeOffRequestCreateHttp(req: Request): Promise<NextResponse> {
    const scope = 'StaffTimeOffRequestCreate';
    if (!explicitSchedulingEnabled()) return unavailable();
    const body = await readBody(req, askSchema);
    if (!body) return invalid();
    const staff = await getStaffContextForRequest(req, scope);
    const service = getServiceClient();
    const { today, zone } = await businessToday(service, staff.bizId);
    const comment = body.comment?.trim() || null;
    if (timeOffRequestProblem({ from: body.from, to: body.to, comment }, today)) return invalid();
    const result = await command('request_staff_time_off', {
        p_actor: staff.userId, p_biz: staff.bizId, p_staff: staff.staffId, p_from: body.from, p_to: body.to, p_comment: comment,
    }, { scope, zone });
    if (!result.ok) return result.response;
    scheduleDayOffNotifications();
    return createSuccessResponse(mapTimeOffRequest(result.data as Row, today));
}

/** POST /api/staff/me/time-off-requests/[id]/cancel: the master withdraws a pending request. */
export async function staffTimeOffRequestCancelHttp(req: Request, id: string): Promise<NextResponse> {
    const scope = 'StaffTimeOffRequestCancel';
    if (!explicitSchedulingEnabled()) return unavailable();
    if (!UUID.test(id)) return fail(RAISED.TIME_OFF_REQUEST_NOT_FOUND);
    const staff = await getStaffContextForRequest(req, scope);
    const service = getServiceClient();
    const { today, zone } = await businessToday(service, staff.bizId);
    const result = await command('cancel_staff_time_off_request', { p_actor: staff.userId, p_biz: staff.bizId, p_request: id }, { scope, zone });
    if (!result.ok) return result.response;
    return createSuccessResponse(mapTimeOffRequest(result.data as Row, today));
}

/** GET /api/dashboard/schedule/time-off-requests: the owner's pending requests (days not passed), the earliest first, with names. */
export async function managerTimeOffRequestsListHttp(req: Request): Promise<NextResponse> {
    const scope = 'TimeOffRequests';
    if (!explicitSchedulingEnabled()) return unavailable();
    const context = await getBizContextForManagers();
    const mismatch = businessMismatchResponse(req, context.bizId);
    if (mismatch) return mismatch;
    const service = getServiceClient();
    const { today } = await businessToday(service, context.bizId);
    const { data, error } = await service.from('staff_time_off_requests').select(COLUMNS)
        .eq('biz_id', context.bizId).eq('status', 'pending').gte('date_to', today)
        .order('date_from', { ascending: true }).order('created_at', { ascending: true }).limit(100);
    const refused = readFailure(error, scope);
    if (refused) return refused;
    const rows = (data ?? []) as unknown as Row[];
    const names = await staffNames(service, context.bizId, rows.map((row) => row.staff_id));
    return createSuccessResponse({ today, items: rows.map((row) => mapTimeOffRequest(row, today, names)) });
}

/**
 * POST /api/dashboard/schedule/time-off-requests/[id] {decision: 'approve' | 'decline', note?, closeWithBookings?, confirmOverRule?}.
 * The answer: the request and, for an approval, `openBookings` (bookings left in the closed days, «Нужно решить»).
 */
export async function managerTimeOffRequestDecideHttp(req: Request, id: string): Promise<NextResponse> {
    const scope = 'TimeOffRequestDecide';
    if (!explicitSchedulingEnabled()) return unavailable();
    if (!UUID.test(id)) return fail(RAISED.TIME_OFF_REQUEST_NOT_FOUND);
    const body = await readBody(req, decideSchema);
    if (!body) return invalid();
    const context = await getBizContextForManagers();
    const mismatch = businessMismatchResponse(req, context.bizId);
    if (mismatch) return mismatch;
    const service = getServiceClient();
    const { today, zone } = await businessToday(service, context.bizId);
    const approve = body.decision === 'approve';
    const result = await command('decide_staff_time_off_request', {
        p_actor: context.userId, p_biz: context.bizId, p_request: id, p_approve: approve, p_note: body.note?.trim() || null,
        p_close_with_bookings: approve && body.closeWithBookings === true, p_confirm_over_rule: approve && body.confirmOverRule === true,
    }, { scope, zone, absence: { actorId: context.userId, bizId: context.bizId } });
    if (!result.ok) return result.response;
    scheduleDayOffNotifications();
    const data = result.data as { request?: Row; absence?: { open_bookings?: unknown } | null };
    if (!data?.request) {
        logError(scope, 'Time-off request decision returned an unexpected result', {});
        return failed();
    }
    const names = await staffNames(service, context.bizId, [data.request.staff_id]);
    return createSuccessResponse({
        request: mapTimeOffRequest(data.request, today, names),
        openBookings: Number(data.absence?.open_bookings) || 0,
    });
}
