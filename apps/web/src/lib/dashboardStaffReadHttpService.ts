import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getBizContextForManagers } from '@/lib/authBiz';
import { planLimitsPayload, readPlanAccess } from '@/lib/billing/planAccess';
import {
    loadDashboardStaffDetail,
    loadDashboardStaffList,
    loadDashboardStaffScheduleContext,
} from '@/lib/dashboardStaffReadService';
import { masterQrForApp } from '@/lib/masterQr';
import { getRouteParamUuid } from '@/lib/routeParams';
import { requestLocale } from '@/lib/serverMessages';
import { loadStaffApplicationSummary } from '@/lib/staffApplicationSummary';
import { getServiceClient } from '@/lib/supabaseService';

// Texts of the server dictionaries (serverStaff.*.ts): the app gets them in its language (FE-10).
const LOAD_FAILED = 'Не удалось загрузить данные сотрудника';
const NOT_FOUND = 'Сотрудник не найден или доступ запрещён';

/** GET /api/dashboard/staff: what /dashboard/staff shows, for the mobile app. */
export async function runDashboardStaffListHttp(): Promise<NextResponse> {
    const { supabase, bizId, business, access } = await getBizContextForManagers();
    const [result, staffApplications, plan] = await Promise.all([
        loadDashboardStaffList({ supabase, bizId, tz: business?.tz }),
        loadStaffApplicationSummary(bizId, access),
        readPlanAccess(getServiceClient(), bizId),
    ]);
    if (!result.ok) return createErrorResponse('internal', LOAD_FAILED, undefined, 500);
    return createSuccessResponse({
        ...result.data,
        staffApplications,
        business: { name: business?.name ?? null, city: business?.city ?? null },
        // Tariff limits for «лимит N» in the app (null when they cannot be read).
        planLimits: planLimitsPayload(plan),
    });
}

/** GET /api/dashboard/staff/[id]: what /dashboard/staff/[id] shows, for the mobile app. */
export async function runDashboardStaffDetailHttp(context: unknown): Promise<NextResponse> {
    const staffId = await getRouteParamUuid(context, 'id');
    const { supabase, bizId, userId, business } = await getBizContextForManagers();
    // Used only when the card below is of this business: the link of somebody else's master is never in an answer.
    const [result, qr] = await Promise.all([
        loadDashboardStaffDetail({ supabase, bizId, userId, tz: business?.tz, locale: await requestLocale() }, staffId),
        masterQrForApp(bizId, staffId),
    ]);
    if (!result.ok) {
        return result.reason === 'not_found'
            ? createErrorResponse('not_found', NOT_FOUND, undefined, 404)
            : createErrorResponse('internal', LOAD_FAILED, undefined, 500);
    }
    return createSuccessResponse({ ...result.data, qr });
}

/** GET /api/dashboard/staff/[id]/schedule-context: the server reads of /dashboard/staff/[id]/schedule. */
export async function runDashboardStaffScheduleContextHttp(context: unknown): Promise<NextResponse> {
    const staffId = await getRouteParamUuid(context, 'id');
    const { supabase, bizId, userId, business } = await getBizContextForManagers();
    const result = await loadDashboardStaffScheduleContext({ supabase, bizId, userId }, staffId);
    if (!result.ok) {
        return result.reason === 'not_found'
            ? createErrorResponse('not_found', NOT_FOUND, undefined, 404)
            : createErrorResponse('internal', LOAD_FAILED, undefined, 500);
    }
    return createSuccessResponse({
        ...result.data,
        business: { name: business?.name ?? null, city: business?.city ?? null },
    });
}
