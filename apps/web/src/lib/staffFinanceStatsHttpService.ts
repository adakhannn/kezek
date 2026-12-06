import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse, DATABASE_FAILURE_MESSAGES, publicErrorMessage, staffAccessErrorResponse } from '@/lib/apiErrorHandler';
import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { BizAccessError } from '@/lib/authDiagnostics';
import { logError } from '@/lib/log';
import { hasBearerAuthorization } from '@/lib/requestAuthContext';
import { getRouteParamUuid } from '@/lib/routeParams';
import { runStaffFinanceStats } from '@/lib/staffFinanceStatsService';
import { getServiceClient } from '@/lib/supabaseService';
import { withManagerAndStaffContext } from '@/lib/withManagerAndStaffContext';

export async function runStaffFinanceStatsHttp(
    req: Request,
    context: unknown,
): Promise<NextResponse> {
    // The app always sends a Bearer token, for a master reading their own stats and for an owner or a
    // manager reading a master of their business. Only a caller who manages the master's business takes
    // the manager path; everyone else is the master themselves, limited to their own card.
    if (hasBearerAuthorization(req) && !(await callerManagesStaff(context))) {
        return runSelfStaffFinanceStats(req, context);
    }

    return withManagerAndStaffContext<{
        id: string;
        biz_id: string | number | null;
        full_name: string | null;
    }>(
        req,
        context,
        { scope: 'StaffFinanceStats', staffIdParamName: 'id', staffSelect: 'id, biz_id, full_name' },
        async ({ admin, bizId, staffId, staff }) => {
            const result = await runStaffFinanceStats({
                req,
                admin,
                bizId,
                staffId,
                staff,
            });

            if (!result.ok) {
                return createErrorResponse(result.error, result.message, undefined, result.status);
            }

            return createSuccessResponse({ stats: result.stats });
        },
    );
}

/**
 * The caller has the manager context (owner, admin or manager of their current business, as every
 * /api/dashboard route checks) and the master in the route belongs to that business. A caller without
 * manager access, or a manager of another business, is not refused here: the self path decides.
 */
async function callerManagesStaff(context: unknown): Promise<boolean> {
    const staffId = await getRouteParamUuid(context, 'id');
    if (!staffId) return false;
    let bizId: string;
    let client: Awaited<ReturnType<typeof getBizContextForManagers>>['supabase'];
    try {
        const manager = await getBizContextForManagers();
        bizId = manager.bizId;
        client = manager.supabase;
    } catch (error) {
        if (error instanceof BizAccessError) return false;
        throw error;
    }
    if (!bizId) return false;
    let admin = client;
    try {
        admin = getServiceClient();
    } catch {}
    const { data, error } = await admin.from('staff').select('id').eq('id', staffId).eq('biz_id', bizId).maybeSingle();
    if (error) {
        logError('StaffFinanceStats', 'Manager staff check failed', { code: error.code });
        return false;
    }
    return Boolean(data);
}

async function runSelfStaffFinanceStats(req: Request, context: unknown): Promise<NextResponse> {
    try {
        const requestedStaffId = await getRouteParamUuid(context, 'id');
        if (!requestedStaffId) {
            return createErrorResponse('validation', 'Отсутствует ID сотрудника', undefined, 400);
        }

        // The route names the card: it must be one of the caller's active cards (ARCH-02).
        const staffContext = await getStaffContextForRequest(req, 'StaffFinanceStats', { staffId: requestedStaffId });
        if (requestedStaffId !== staffContext.staffId) {
            return createErrorResponse('forbidden', 'Доступ к статистике другого сотрудника запрещен', undefined, 403);
        }

        let admin = staffContext.supabase;
        try {
            admin = getServiceClient();
        } catch {}

        const { data: staff, error: staffError } = await admin
            .from('staff')
            .select('id, biz_id, full_name')
            .eq('id', staffContext.staffId)
            .eq('biz_id', staffContext.bizId)
            .maybeSingle();

        if (staffError || !staff) {
            return createErrorResponse('not_found', 'Сотрудник не найден', undefined, 404);
        }

        const result = await runStaffFinanceStats({
            req,
            admin,
            bizId: staffContext.bizId,
            staffId: staffContext.staffId,
            staff: { full_name: staff.full_name },
        });

        if (!result.ok) {
            return createErrorResponse(result.error, result.message, undefined, result.status);
        }

        return createSuccessResponse({ stats: result.stats });
    } catch (error) {
        const access = staffAccessErrorResponse(error);
        if (access) return access;
        const message = error instanceof Error ? error.message : 'UNAUTHORIZED';
        const isAuthError =
            message === 'UNAUTHORIZED' ||
            message.toLowerCase().includes('auth');

        if (!isAuthError) logError('StaffFinanceStats', 'Failed to load staff finance stats', error);
        return createErrorResponse(isAuthError ? 'auth' : 'internal', publicErrorMessage(message, isAuthError ? 'Не авторизован' : DATABASE_FAILURE_MESSAGES.internal), undefined, isAuthError ? 401 : 500);
    }
}
