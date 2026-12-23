import type { SupabaseClient } from '@supabase/supabase-js';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { checkCurrentUserIsSuperAdmin } from '@/lib/adminAccess';
import { ACCESS_CHECK_FAILED_MESSAGE } from '@/lib/adminHttpAccess';
import { runBranchDelete } from '@/lib/branchDeleteService';
import { logError } from '@/lib/log';

type Failure = {
    ok: false;
    status: 400 | 403 | 409 | 500 | 503;
    error: 'validation' | 'forbidden' | 'conflict' | 'internal' | 'service_unavailable';
    message: string;
    details?: Record<string, unknown>;
};

type Success = {
    ok: true;
};

export type BranchDeleteRouteResult = Failure | Success;

export async function runBranchDeleteRoute({
    supabase,
    admin,
    branchId,
    bizId,
    userId,
}: {
    supabase: SupabaseClient;
    admin: SupabaseClient;
    branchId: string;
    bizId: string;
    userId: string;
}): Promise<BranchDeleteRouteResult> {
    const { isSuperAdmin, error: superError } = await checkCurrentUserIsSuperAdmin(supabase, userId);
    if (superError) {
        // Unknown is not "denied": a super admin must not be told they lack access.
        logError('BranchDeleteRoute', 'Super admin check failed', { bizId });
        return {
            ok: false,
            status: 503,
            error: 'service_unavailable',
            message: ACCESS_CHECK_FAILED_MESSAGE,
        };
    }
    if (!isSuperAdmin) {
        return {
            ok: false,
            status: 403,
            error: 'forbidden',
            message: serverStaffRu['server.staff.branchDeleteForbidden'],
        };
    }

    const result = await runBranchDelete({
        admin,
        branchId,
        bizId,
    });

    if (!result.ok) {
        return {
            ok: false,
            status: result.statusCode,
            error: result.errorType,
            message: result.message,
            details: result.details,
        };
    }

    return {
        ok: true,
    };
}
