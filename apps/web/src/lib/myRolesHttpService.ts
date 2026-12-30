import type { NextResponse } from 'next/server';

import { serverCommonRu as M } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getUserAndReadAhead } from '@/lib/callerAhead';
import { createRequestSupabaseClient } from '@/lib/requestAuthContext';
import { readViewerAccount } from '@/lib/viewerAccount';

/** GET /api/me/roles. The app decides its tabs by it (audit M8): the rules live here, not on the phone. */
export type MyRoles = {
    /** Owns a business or is its co-owner: the rule of the owner's cabinet (businessManagerAccess). */
    isBusinessManager: boolean;
    /** Has an active staff card in at least one business. */
    isStaff: boolean;
    isSuperAdmin: boolean;
};

/**
 * The app waits for this at every start, so it is one question asked together with the check of the token. A failed read answers 503 and never a
 * partial answer: a role silently missing would hide a whole tab.
 */
export async function runMyRolesHttp(req: Request): Promise<NextResponse> {
    const supabase = await createRequestSupabaseClient(req);
    const read = async (userId: string) => ({ account: await readViewerAccount(supabase, userId) });
    const { data: auth, error: authError, ahead } = await getUserAndReadAhead(supabase, read);
    if (authError || !auth?.user) return createErrorResponse('auth', M['server.common.notAuthorized'], undefined, 401);

    const { account } = ahead ?? await read(auth.user.id);
    if (!account) return createErrorResponse('service_unavailable', M['server.common.loadFailed'], undefined, 503);
    const roles: MyRoles = { isBusinessManager: account.owner, isStaff: account.staffCard, isSuperAdmin: account.superAdmin };
    return createSuccessResponse(roles);
}
