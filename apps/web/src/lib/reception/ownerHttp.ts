import 'server-only';

import type { DeskDay } from '@shared-client/reception';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { deskSecret } from './config';
import { hashCode, readCode } from './device';
import { notConfigured, refusal } from './refusals';

import { serverReceptionRu } from '@/app/_components/i18n/dictionaries/serverReception.ru';
import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getBizContextForManagers } from '@/lib/authBiz';
import { checkRateLimit, RateLimitConfigs, rateLimitDeniedResponse } from '@/lib/rateLimit';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';
import { nullableArg, type DbClient } from '@/lib/supabaseTypes';
import { validateQuery, validateRequest } from '@/lib/validation/apiValidation';
import { uuidSchema } from '@/lib/validation/schemas';
import { receptionActor } from '@/lib/walkInQueue/walkInQueueHttp';

/**
 * The reception from the side of accounts (docs/RECEPTION_DESK.md): the owner's tablets and people, the day of every master, the switch of the
 * platform. The SQL commands of 20261231320000 and 20261231790000 decide who may; the cabinet's business only says which salon it is about.
 */
type Owner = { bizId: string; userId: string; admin: DbClient; secret: string };

async function owner(run: (owner: Owner) => Promise<NextResponse>): Promise<NextResponse> {
    const { bizId, userId } = await getBizContextForManagers();
    const secret = deskSecret();
    return secret ? run({ bizId, userId, admin: getServiceClient(), secret }) : notConfigured();
}

const codeSchema = z.object({ code: z.string().max(40) }).strict();
const approveSchema = codeSchema.extend({ branch_id: uuidSchema, name: z.string().trim().min(1).max(60) }).strict();

async function codeBudget(req: Request, userId: string): Promise<NextResponse | null> {
    const budget = await checkRateLimit(req, { ...RateLimitConfigs.normal, identifier: userId }, '/api/dashboard/reception/pairing');
    return budget.success ? null : rateLimitDeniedResponse(budget);
}

/** POST /api/dashboard/reception/pairing/preview: whether a new tablet is showing this code. Changes nothing. */
export const runDeskPairPreviewHttp = (req: Request) => owner(async ({ bizId, userId, admin, secret }) => {
    const denied = await codeBudget(req, userId);
    if (denied) return denied;
    const body = await validateRequest(req, codeSchema);
    if (!body.success) return body.response;
    const code = readCode(body.data.code);
    if (!code) return refusal({ message: 'DESK_CODE' });
    const { data, error } = await admin.rpc('desk_pair_preview', { p_biz: bizId, p_actor: userId, p_code_hash: hashCode(code, secret) });
    return error ? refusal(error) : createSuccessResponse(data as unknown as { created_at: string; expires_at: string });
});

/** POST /api/dashboard/reception/pairing/approve: the owner's consent; the tablet takes its key by itself. */
export const runDeskPairApproveHttp = (req: Request) => owner(async ({ bizId, userId, admin, secret }) => {
    const denied = await codeBudget(req, userId);
    if (denied) return denied;
    const body = await validateRequest(req, approveSchema);
    if (!body.success) return body.response;
    const code = readCode(body.data.code);
    if (!code) return refusal({ message: 'DESK_CODE' });
    const { error } = await admin.rpc('desk_pair_approve', { p_biz: bizId, p_actor: userId, p_code_hash: hashCode(code, secret), p_branch: body.data.branch_id, p_name: body.data.name });
    if (error) return refusal(error);
    return createSuccessResponse({ approved: true });
});

const deviceSchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('disconnect') }).strict(),
    z.object({ action: z.literal('unblock') }).strict(),
    z.object({ action: z.literal('rename'), name: z.string().trim().min(1).max(60) }).strict(),
]);

/** PATCH /api/dashboard/reception/devices/[id]. It works without the server's secret too: a tablet can always be disconnected. */
export async function runDeskDeviceHttp(req: Request, context: unknown): Promise<NextResponse> {
    const device = await getRouteParamUuid(context, 'id');
    const { bizId, userId } = await getBizContextForManagers();
    const body = await validateRequest(req, deviceSchema);
    if (!body.success) return body.response;
    const { data, error } = await getServiceClient().rpc('desk_device_change', {
        p_biz: bizId, p_actor: userId, p_device: device, p_action: body.data.action, ...(body.data.action === 'rename' ? { p_name: body.data.name } : {}),
    });
    return error ? refusal(error) : createSuccessResponse({ changed: data === true });
}

const peopleSchema = z.object({ branch_id: uuidSchema, user_ids: z.array(uuidSchema).min(1).max(100), on: z.boolean() }).strict();

/** PUT /api/dashboard/reception/people: marks or unmarks people for one branch. */
export const runDeskPeopleHttp = (req: Request) => owner(async ({ bizId, userId, admin }) => {
    const body = await validateRequest(req, peopleSchema);
    if (!body.success) return body.response;
    const { data, error } = await admin.rpc('set_desk_people', { p_biz: bizId, p_actor: userId, p_branch: body.data.branch_id, p_users: body.data.user_ids, p_on: body.data.on });
    return error ? refusal(error) : createSuccessResponse({ changed: data ?? 0 });
});

const dayQuerySchema = z.object({ branch_id: uuidSchema, day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
const noSuchDay = () => createErrorResponse('validation', serverReceptionRu['server.reception.ownerDay'], undefined, 400);

/**
 * GET /api/dashboard/reception/day?branch_id=&day=: who is with whom now, and the day of every master: how the clients have come, who was marked «не подошёл», when
 * nobody was there. The website and the app of the owner. It does not need the tablet, so it works where there is none.
 */
export async function runDeskDayHttp(req: Request): Promise<NextResponse> {
    const query = validateQuery(new URL(req.url), dayQuerySchema);
    if (!query.success) return query.response;
    const admin = getServiceClient();
    const actor = await receptionActor(req, 'ReceptionOwnerDay', admin, { table: 'branches', id: query.data.branch_id });
    if (actor instanceof NextResponse) return actor;
    const { data, error } = await admin.rpc('desk_day', { p_biz: actor.bizId, p_branch: query.data.branch_id, p_day: nullableArg(query.data.day ?? null), p_actor: actor.userId });
    // 22xxx: a day outside the window, or one that is not in the calendar.
    if (error) return error.code?.startsWith('22') ? noSuchDay() : refusal(error);
    return createSuccessResponse(data as unknown as DeskDay);
}

// ---------------------------------------------------------------- the platform

const enabledSchema = z.object({ on: z.boolean() }).strict();

/** POST /admin/api/businesses/[id]/reception: the platform admin gives a business the desk, or takes it. */
export async function runDeskEnabledHttp(req: Request, context: unknown): Promise<NextResponse> {
    const access = await requireCurrentSuperAdmin();
    if (!access.ok) return access.response;
    const bizId = await getRouteParamUuid(context, 'id');
    const body = await validateRequest(req, enabledSchema);
    if (!body.success) return body.response;
    if (body.data.on && !deskSecret()) return notConfigured();
    const { data, error } = await getServiceClient().rpc('set_desk_enabled', { p_biz: bizId, p_actor: access.user.id, p_enabled: body.data.on });
    return error ? refusal(error) : createSuccessResponse({ on: data === true });
}
