import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getBizContextForManagers } from '@/lib/authBiz';
import { getRouteParamUuid } from '@/lib/routeParams';
import { cancelStaffLink } from '@/lib/staffInvitationLink';
import { cancelPendingStaffInvitation } from '@/lib/staffInvitationService';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * Takes back whatever invites to a staff card (API-06), for a manager of the card's business: the invitation of an account and the live link. For
 * the owner both are one «приглашение». Limited to the business and the card, so another business's invitation is never touched.
 */
export async function runStaffInvitationCancelHttp(context: unknown): Promise<NextResponse> {
    const staffId = await getRouteParamUuid(context, 'id');
    const { bizId, userId } = await getBizContextForManagers();
    const admin = getServiceClient();
    const linkTakenBack = await cancelStaffLink(admin, bizId, userId, staffId);
    const result = await cancelPendingStaffInvitation(admin, bizId, staffId);
    if (!result.ok && result.status === 404 && linkTakenBack) return createSuccessResponse({ invitation_id: null });
    if (!result.ok) {
        return createErrorResponse(result.error, result.message, undefined, result.status);
    }
    return createSuccessResponse(result.data);
}
