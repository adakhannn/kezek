import type { NextResponse } from 'next/server';

import { serverCommonRu as M } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { listManagedBusinessRoles } from '@/lib/businessManagerAccess';
import { logError } from '@/lib/log';
import { createRequestSupabaseClient } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';

/** GET /api/me/roles. The app decides its tabs by it (audit M8): the rules live here, not on the phone. */
export type MyRoles = {
    /** Owns a business or is its co-owner: the rule of the owner's cabinet (businessManagerAccess). */
    isBusinessManager: boolean;
    /** Has an active staff card in at least one business. */
    isStaff: boolean;
    isSuperAdmin: boolean;
};

/**
 * A failed read answers 503 and never a partial answer: a role silently missing would hide a whole tab.
 */
export async function runMyRolesHttp(req: Request): Promise<NextResponse> {
    const supabase = await createRequestSupabaseClient(req);
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError || !auth?.user) return createErrorResponse('auth', M['server.common.notAuthorized'], undefined, 401);
    const userId = auth.user.id;

    try {
        const admin = getServiceClient();
        const [managed, staff, superAdmin] = await Promise.all([
            listManagedBusinessRoles(admin, userId),
            admin.from('staff').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('is_active', true),
            supabase.rpc('is_super_admin'),
        ]);
        if (staff.error) throw staff.error;
        if (superAdmin.error) throw superAdmin.error;
        const roles: MyRoles = {
            isBusinessManager: managed.size > 0,
            isStaff: (staff.count ?? 0) > 0,
            isSuperAdmin: superAdmin.data === true,
        };
        return createSuccessResponse(roles);
    } catch (error) {
        logError('MyRoles', 'Roles read failed', error);
        return createErrorResponse('service_unavailable', M['server.common.loadFailed'], undefined, 503);
    }
}
