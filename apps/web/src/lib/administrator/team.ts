import { createHash, randomBytes } from 'node:crypto';

import type { NextResponse } from 'next/server';
import { z } from 'zod';

import { serverAdministratorsRu } from '@/app/_components/i18n/dictionaries/serverAdministrators.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getBizContextForManagers } from '@/lib/authBiz';
import { checkRateLimit, RateLimitConfigs, rateLimitDeniedResponse } from '@/lib/rateLimit';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';
import { isConflictSqlState } from '@/lib/sqlConflict';
import { getServiceClient } from '@/lib/supabaseService';
import { nullableArg, type DbClient } from '@/lib/supabaseTypes';
import { validateRequest } from '@/lib/validation/apiValidation';
import { uuidSchema } from '@/lib/validation/schemas';

/**
 * Who is an administrator (docs/ADMINISTRATOR.md): the owner's block in «Сотрудники» and the invited person's side of the link.
 * The SQL commands of 20261231300000 decide who may; the cabinet's business only says which salon it is about, so a manager
 * who opens these routes is refused there.
 */
export type AdministratorPerson = {
    user_id: string; name: string | null; contact: string | null; all_branches: boolean; since: string | null;
    branch_ids: string[]; is_master: boolean; phones_30d: number; clients_30d: number;
};
export type AdministratorInvitation = { id: string; all_branches: boolean; branch_ids: string[] | null; expires_at: string; for_team: boolean; target_name: string | null };
export type AdministratorLogItem = { action: string; at: string; actor_name: string | null; target_name: string | null };
export type AdministratorsView = {
    administrators: AdministratorPerson[]; invitations: AdministratorInvitation[];
    /** `dismissed`: the card is closed; such a person comes back only by a link made for them. */
    team: Array<{ user_id: string; name: string | null; dismissed: boolean }>; log: AdministratorLogItem[];
};
export type InvitationOffer = { accepted: true; business_name: string } | { accepted: false; business_name: string; all_branches: boolean; branches: string[] };

const m = serverAdministratorsRu;
type Failure = [code: string, message: string, status: number];
const FAILURES: Readonly<Record<string, Failure>> = {
    ADMINISTRATOR_FORBIDDEN: ['forbidden', m['server.administrators.ownerOnly'], 403],
    ADMINISTRATOR_BRANCHES_INVALID: ['validation', m['server.administrators.branchesInvalid'], 400],
    ADMINISTRATOR_TARGET_INVALID: ['validation', m['server.administrators.targetInvalid'], 400],
    ADMINISTRATOR_ALREADY_MANAGES: ['administrator_already_manages', m['server.administrators.alreadyManages'], 409],
    ADMINISTRATOR_ALREADY: ['administrator_already', m['server.administrators.already'], 409],
    ADMINISTRATOR_INVITATIONS_LIMIT: ['invitations_limit', m['server.administrators.invitationsLimit'], 409],
    ADMINISTRATOR_NOT_FOUND: ['not_found', m['server.administrators.notFound'], 404],
    ADMINISTRATOR_LINK_INVALID: ['link_invalid', m['server.administrators.linkInvalid'], 404],
    ADMINISTRATOR_LINK_USED: ['link_used', m['server.administrators.linkUsed'], 409],
    ADMINISTRATOR_LINK_CANCELLED: ['link_cancelled', m['server.administrators.linkCancelled'], 409],
    ADMINISTRATOR_LINK_EXPIRED: ['link_expired', m['server.administrators.linkExpired'], 409],
    ADMINISTRATOR_LINK_FOREIGN: ['link_foreign', m['server.administrators.linkForeign'], 403],
    ADMINISTRATOR_LINK_DISMISSED: ['link_dismissed', m['server.administrators.linkDismissed'], 403],
    ADMINISTRATOR_ACCOUNT_CLOSING: ['account_closing', m['server.administrators.accountClosing'], 409],
};

/** A known refusal as its public answer; anything else is thrown, logged by withErrorHandler and answered without its text. */
function refusal(error: { message: string; code?: string }): NextResponse {
    const known = FAILURES[error.message];
    if (known) return createErrorResponse(known[0], known[1], undefined, known[2]);
    // Nothing was committed: the same press may be repeated.
    if (error.code === '55P03' || isConflictSqlState(error.code)) return createErrorResponse('service_unavailable', m['server.administrators.busy'], undefined, 503);
    throw error;
}

/** The token lives in the link only: the database stores its sha256. */
export const hashInvitationToken = (token: string) => createHash('sha256').update(token).digest('hex');
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export async function readAdministrators(admin: DbClient, bizId: string, actorId: string): Promise<{ ok: true; view: AdministratorsView } | { ok: false; response: NextResponse }> {
    const { data, error } = await admin.rpc('business_administrators', { p_biz: bizId, p_actor: actorId });
    if (error) return { ok: false, response: refusal(error) };
    return { ok: true, view: data as unknown as AdministratorsView };
}

// ---------------------------------------------------------------- the owner

/** GET /api/dashboard/administrators */
export async function runAdministratorsListHttp(): Promise<NextResponse> {
    const { bizId, userId } = await getBizContextForManagers();
    const result = await readAdministrators(getServiceClient(), bizId, userId);
    return result.ok ? createSuccessResponse(result.view) : result.response;
}

const access = { all_branches: z.boolean(), branch_ids: z.array(uuidSchema).max(100).default([]) };
const inviteSchema = z.object({ ...access, user_id: uuidSchema.nullable().default(null) }).strict();
const changeSchema = z.object(access).strict();

/** POST /api/dashboard/administrators/invitations: the link is in this answer only and is shown once. */
export async function runAdministratorInviteHttp(req: Request): Promise<NextResponse> {
    const { bizId, userId } = await getBizContextForManagers();
    const body = await validateRequest(req, inviteSchema);
    if (!body.success) return body.response;
    const token = randomBytes(32).toString('base64url');
    const { data, error } = await getServiceClient().rpc('create_administrator_invitation', {
        p_biz: bizId, p_actor: userId, p_token_hash: hashInvitationToken(token), p_all_branches: body.data.all_branches,
        p_branch_ids: nullableArg(body.data.all_branches ? null : body.data.branch_ids), p_target: nullableArg(body.data.user_id),
    });
    if (error) return refusal(error);
    const row = data as unknown as { id: string; expires_at: string };
    // After «#»: the token is not sent to the server with the address, so it stays out of access logs and referrers.
    return createSuccessResponse({ id: row.id, expires_at: row.expires_at, link: `${getPublicSiteOrigin()}/administrator/invite#${token}` });
}

/** DELETE /api/dashboard/administrators/invitations/[id] */
export async function runAdministratorInvitationCancelHttp(context: unknown): Promise<NextResponse> {
    const invitationId = await getRouteParamUuid(context, 'id');
    const { bizId, userId } = await getBizContextForManagers();
    const { data, error } = await getServiceClient().rpc('cancel_administrator_invitation', { p_biz: bizId, p_actor: userId, p_invitation: invitationId });
    return error ? refusal(error) : createSuccessResponse({ cancelled: data === true });
}

/** PATCH /api/dashboard/administrators/[userId]: all branches or the listed ones. */
export async function runAdministratorChangeHttp(req: Request, context: unknown): Promise<NextResponse> {
    const target = await getRouteParamUuid(context, 'userId');
    const { bizId, userId } = await getBizContextForManagers();
    const body = await validateRequest(req, changeSchema);
    if (!body.success) return body.response;
    const { error } = await getServiceClient().rpc('set_business_administrator', {
        p_biz: bizId, p_actor: userId, p_user: target, p_all_branches: body.data.all_branches,
        p_branch_ids: nullableArg(body.data.all_branches ? null : body.data.branch_ids),
    });
    return error ? refusal(error) : createSuccessResponse({ saved: true });
}

/** DELETE /api/dashboard/administrators/[userId]. Repeated, it answers the same with removed: false. */
export async function runAdministratorRemoveHttp(context: unknown): Promise<NextResponse> {
    const target = await getRouteParamUuid(context, 'userId');
    const { bizId, userId } = await getBizContextForManagers();
    const { data, error } = await getServiceClient().rpc('remove_business_administrator', { p_biz: bizId, p_actor: userId, p_user: target });
    return error ? refusal(error) : createSuccessResponse({ removed: data === true });
}

// ---------------------------------------------------------------- the invited person

const tokenSchema = z.object({ token: z.string().max(200) }).strict();

async function invitationCall(req: Request, scope: string) {
    const auth = await resolveRequestAuthContext(req, scope);
    if (auth instanceof Response) return auth as NextResponse;
    const budget = await checkRateLimit(req, { ...RateLimitConfigs.normal, identifier: auth.user.id }, '/api/administrator/invitation');
    if (!budget.success) return rateLimitDeniedResponse(budget);
    const body = await validateRequest(req, tokenSchema);
    if (!body.success) return body.response;
    if (!TOKEN.test(body.data.token)) return refusal({ message: 'ADMINISTRATOR_LINK_INVALID' });
    return { p_token_hash: hashInvitationToken(body.data.token), p_actor: auth.user.id };
}

/** POST /api/administrator/invitation/preview: which salon invites and to which branches. Changes nothing. */
export async function runInvitationPreviewHttp(req: Request): Promise<NextResponse> {
    const call = await invitationCall(req, 'AdministratorInvitationPreview');
    if (call instanceof Response) return call;
    const { data, error } = await getServiceClient().rpc('administrator_invitation', call);
    return error ? refusal(error) : createSuccessResponse(data as unknown as InvitationOffer);
}

/** POST /api/administrator/invitation/accept. The second press of the same person answers the same. */
export async function runInvitationAcceptHttp(req: Request): Promise<NextResponse> {
    const call = await invitationCall(req, 'AdministratorInvitationAccept');
    if (call instanceof Response) return call;
    const { data, error } = await getServiceClient().rpc('accept_administrator_invitation', call);
    return error ? refusal(error) : createSuccessResponse(data as unknown as { already: boolean; business_name: string });
}

const leaveSchema = z.object({ biz_id: uuidSchema }).strict();

/** POST /api/administrator/leave: the person gives up their own role in one business. */
export async function runAdministratorLeaveHttp(req: Request): Promise<NextResponse> {
    const auth = await resolveRequestAuthContext(req, 'AdministratorLeave');
    if (auth instanceof Response) return auth as NextResponse;
    const body = await validateRequest(req, leaveSchema);
    if (!body.success) return body.response;
    const { data, error } = await getServiceClient().rpc('remove_business_administrator', { p_biz: body.data.biz_id, p_actor: auth.user.id, p_user: auth.user.id });
    return error ? refusal(error) : createSuccessResponse({ left: data === true });
}
