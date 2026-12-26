import type { NextResponse } from 'next/server';
import { z } from 'zod';

import { serverAdministratorsRu } from '@/app/_components/i18n/dictionaries/serverAdministrators.ru';
import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getBizContextForManagers } from '@/lib/authBiz';
import { hashInvitationToken, isInvitationToken, newInvitationToken } from '@/lib/invitationToken';
import { checkRateLimit, RateLimitConfigs, rateLimitDeniedResponse } from '@/lib/rateLimit';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';
import { isConflictSqlState } from '@/lib/sqlConflict';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbClient, DbTableClient } from '@/lib/supabaseTypes';
import { validateRequest } from '@/lib/validation/apiValidation';

/**
 * The link by which a master takes the card the business has made for them (20261231800000): made on the card, sent by the owner, opened, signed in
 * and accepted by the master. The SQL commands decide who may; an account the owner has found is invited by staffInvitationService.
 */
export type StaffLinkOffer = { accepted: boolean; business_name: string; branch_name: string | null; staff_name: string };
/** A link that waits for its master. The link itself is shown once, when it is made. */
export type LiveStaffLink = { created_at: string; expires_at: string };

const m = serverStaffRu;
type Failure = [code: string, message: string, status: number];
const FAILURES: Readonly<Record<string, Failure>> = {
    STAFF_LINK_FORBIDDEN: ['forbidden', m['server.staff.linkForbidden'], 403],
    STAFF_LINK_CARD_NOT_FOUND: ['not_found', m['server.staff.staffNotFound'], 404],
    STAFF_LINK_CARD_LINKED: ['card_linked', m['server.staff.linkCardLinked'], 409],
    STAFF_LINK_CARD_CLOSED: ['card_closed', m['server.staff.linkCardClosed'], 409],
    STAFF_LINK_INVALID: ['link_invalid', m['server.staff.linkInvalid'], 404],
    STAFF_LINK_USED: ['link_used', m['server.staff.linkUsed'], 409],
    STAFF_LINK_CANCELLED: ['link_cancelled', m['server.staff.linkCancelled'], 409],
    STAFF_LINK_EXPIRED: ['link_expired', m['server.staff.linkExpired'], 409],
    STAFF_LINK_OWN_BUSINESS: ['own_business', m['server.staff.linkOwnBusiness'], 409],
    STAFF_LINK_ALREADY_STAFF: ['already_staff', m['server.staff.linkAlreadyStaff'], 409],
    STAFF_LINK_ACCOUNT_CLOSING: ['account_closing', serverAdministratorsRu['server.administrators.accountClosing'], 409],
};

/** A known refusal as its public answer; anything else is thrown, logged by withErrorHandler and answered without its text. */
function refusal(error: { message: string; code?: string }): NextResponse {
    const known = FAILURES[error.message];
    if (known) return createErrorResponse(known[0], known[1], undefined, known[2]);
    // Nothing was committed: the same press may be repeated.
    if (error.code === '55P03' || isConflictSqlState(error.code)) return createErrorResponse('service_unavailable', serverAdministratorsRu['server.administrators.busy'], undefined, 503);
    throw error;
}

// ---------------------------------------------------------------- the business

/** POST /api/staff/[id]/invitation/link: the link is in this answer only; the previous link of the card stops working. */
export async function runStaffLinkCreateHttp(context: unknown): Promise<NextResponse> {
    const staffId = await getRouteParamUuid(context, 'id');
    const { bizId, userId } = await getBizContextForManagers();
    const token = newInvitationToken();
    const { data, error } = await getServiceClient().rpc('create_staff_invitation_link', {
        p_biz: bizId, p_actor: userId, p_staff: staffId, p_token_hash: hashInvitationToken(token),
    });
    if (error) return refusal(error);
    const { expires_at } = data as unknown as { expires_at: string };
    return createSuccessResponse({ link: `${getPublicSiteOrigin()}/invite#${token}`, expires_at });
}

/** Takes the live link of a card back. False: there was none. */
export async function cancelStaffLink(admin: DbClient, bizId: string, actorId: string, staffId: string): Promise<boolean> {
    const { data, error } = await admin.rpc('cancel_staff_invitation_link', { p_biz: bizId, p_actor: actorId, p_staff: staffId });
    if (error) throw error;
    return data === true;
}

/** The live links of a business by card; only for a caller whose right to this business is already checked. */
export async function readLiveStaffLinks(admin: DbTableClient, bizId: string, staffId?: string): Promise<{ ok: true; links: Map<string, LiveStaffLink> } | { ok: false; error: unknown }> {
    let query = admin.from('staff_invitation_links').select('staff_id, created_at, expires_at')
        .eq('biz_id', bizId).eq('status', 'pending').gt('expires_at', new Date().toISOString());
    if (staffId) query = query.eq('staff_id', staffId);
    const { data, error } = await query;
    if (error) return { ok: false, error };
    return { ok: true, links: new Map((data ?? []).map(({ staff_id, created_at, expires_at }) => [staff_id, { created_at, expires_at }])) };
}

// ---------------------------------------------------------------- the invited master

const tokenSchema = z.object({ token: z.string().max(200) }).strict();

async function linkCall(req: Request, scope: string) {
    const auth = await resolveRequestAuthContext(req, scope);
    if (auth instanceof Response) return auth as NextResponse;
    const budget = await checkRateLimit(req, { ...RateLimitConfigs.normal, identifier: auth.user.id }, '/api/staff-invitations/link');
    if (!budget.success) return rateLimitDeniedResponse(budget);
    const body = await validateRequest(req, tokenSchema);
    if (!body.success) return body.response;
    if (!isInvitationToken(body.data.token)) return refusal({ message: 'STAFF_LINK_INVALID' });
    return { p_token_hash: hashInvitationToken(body.data.token), p_actor: auth.user.id };
}

/** POST /api/staff-invitations/link/preview: which business invites and to which card. Changes nothing. */
export async function runStaffLinkPreviewHttp(req: Request): Promise<NextResponse> {
    const call = await linkCall(req, 'StaffLinkPreview');
    if (call instanceof Response) return call;
    const { data, error } = await getServiceClient().rpc('staff_invitation_link', call);
    return error ? refusal(error) : createSuccessResponse(data as unknown as StaffLinkOffer);
}

/** POST /api/staff-invitations/link/accept. The second press of the same person answers the same. */
export async function runStaffLinkAcceptHttp(req: Request): Promise<NextResponse> {
    const call = await linkCall(req, 'StaffLinkAccept');
    if (call instanceof Response) return call;
    const { data, error } = await getServiceClient().rpc('accept_staff_invitation_link', call);
    return error ? refusal(error) : createSuccessResponse(data as unknown as StaffLinkOffer);
}
