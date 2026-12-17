import 'server-only';

import type { NextResponse } from 'next/server';
import { z } from 'zod';

import { deskSecret } from './config';
import { hashCode, readCode } from './device';
import { hashPin, secretLabel } from './pin';
import { isWeakPin, PIN_PATTERN } from './pinRules';
import { notConfigured, refusal } from './refusals';

import { serverReceptionRu } from '@/app/_components/i18n/dictionaries/serverReception.ru';
import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getBizContextForManagers } from '@/lib/authBiz';
import { checkRateLimit, RateLimitConfigs, rateLimitDeniedResponse } from '@/lib/rateLimit';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbClient } from '@/lib/supabaseTypes';
import { validateRequest } from '@/lib/validation/apiValidation';
import { uuidSchema } from '@/lib/validation/schemas';

/**
 * The reception desk from the side of accounts (docs/RECEPTION_DESK.md): the owner's laptops and people, a person's own PIN, the switch of the
 * platform. The SQL commands of 20261231320000 decide who may; the cabinet's business only says which salon it is about.
 */
/** `renew`: made with another DESK_PIN_SECRET, to be set again. */
export type PinState = 'none' | 'renew' | 'ready' | 'paused' | 'closed';
export type DeskOverview = {
    enabled: true;
    devices: Array<{ id: string; name: string; branch_id: string; connected_at: string; last_seen_at: string; expires_at: string; blocked: boolean; copied_at: string | null }>;
    branches: Array<{ id: string; name: string; people: Array<{ user_id: string; name: string | null; automatic: boolean; pin: PinState; last_open_at: string | null }> }>;
    team: Array<{ user_id: string; name: string | null; branch_id: string | null; owner: boolean }>;
    /** Masters without an account cannot be marked: the history would not name them. */
    without_account: number;
    log: Array<{ action: string; at: string; actor_name: string | null; target_name: string | null; device_name: string | null }>;
};
export type DeskPinPlace = { biz_id: string; business_name: string; branches: string[]; pin: PinState };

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

/** POST /api/dashboard/reception/pairing/preview: whether a new computer is showing this code. Changes nothing. */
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

/** POST /api/dashboard/reception/pairing/approve: the owner's consent; the laptop takes its key by itself. */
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

/** PATCH /api/dashboard/reception/devices/[id]. It works without the server's secret too: a laptop can always be disconnected. */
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

/** DELETE /api/dashboard/reception/pins/[userId]: the owner resets a PIN and never sees one. */
export const runDeskPinResetHttp = (context: unknown) => owner(async ({ bizId, userId, admin }) => {
    const { data, error } = await admin.rpc('reset_desk_pin', { p_biz: bizId, p_actor: userId, p_user: await getRouteParamUuid(context, 'userId') });
    return error ? refusal(error) : createSuccessResponse({ reset: data === true });
});

// ---------------------------------------------------------------- the person's own PIN

export async function readPinPlaces(admin: DbClient, userId: string, secret: string): Promise<DeskPinPlace[]> {
    const { data, error } = await admin.rpc('desk_pin_places', { p_actor: userId, p_label: secretLabel(secret) });
    if (error) throw error;
    return (data ?? []) as unknown as DeskPinPlace[];
}

const pinSchema = z.object({ biz_id: uuidSchema, pin: z.string().regex(PIN_PATTERN) }).strict();

/** PUT /api/me/desk-pin: the person sets their own PIN, for one business. */
export async function runSetDeskPinHttp(req: Request): Promise<NextResponse> {
    const auth = await resolveRequestAuthContext(req, 'DeskPin');
    if (auth instanceof Response) return auth as NextResponse;
    const secret = deskSecret();
    if (!secret) return notConfigured();
    const budget = await checkRateLimit(req, { maxRequests: 10, windowMs: 60_000, identifier: auth.user.id }, '/api/me/desk-pin');
    if (!budget.success) return rateLimitDeniedResponse(budget);
    // Not validateRequest: its answer names the field that was wrong, and here that is a PIN.
    const body = pinSchema.safeParse(await req.json().catch(() => null));
    if (!body.success) return createErrorResponse('validation', serverReceptionRu['server.reception.pinFormat'], undefined, 400);
    if (isWeakPin(body.data.pin)) return createErrorResponse('desk_pin_weak', serverReceptionRu['server.reception.pinWeak'], undefined, 400);
    const admin = getServiceClient();
    // The slow hash is for people of a desk only; the command asks again.
    const places = await readPinPlaces(admin, auth.user.id, secret);
    if (!places.some(({ biz_id }) => biz_id === body.data.biz_id)) return refusal({ message: 'DESK_PIN_NOT_YOURS' });
    const { error } = await admin.rpc('set_desk_pin', {
        p_biz: body.data.biz_id, p_actor: auth.user.id, p_pin_hash: await hashPin(body.data.pin, { bizId: body.data.biz_id, userId: auth.user.id }, secret), p_label: secretLabel(secret),
    });
    return error ? refusal(error) : createSuccessResponse({ saved: true });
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
