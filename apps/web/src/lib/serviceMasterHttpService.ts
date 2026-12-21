import { isUuid } from '@shared-client/validation';
import type { NextResponse } from 'next/server';

import { serverCommonRu as M } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers } from '@/lib/authBiz';
import { logError } from '@/lib/log';
import { getRouteParamRequired } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * PUT /api/dashboard/services/[id]/masters {staff_id, enabled}: the master performs the service or not (audit M19).
 * The request states the wanted state, so a repeat changes nothing. The service and the master must both belong to
 * the caller's business; switching on also needs the same branch, as the screens offer.
 */
export async function runServiceMasterHttp(req: Request, context: unknown): Promise<NextResponse> {
    const serviceId = await getRouteParamRequired(context, 'id');
    const { bizId } = await getBizContextForManagers();
    // X-Kezek-Biz-Id: the app names the business on screen; another one may be current by now.
    const mismatch = businessMismatchResponse(req, bizId);
    if (mismatch) return mismatch;
    const body = (await req.json().catch(() => null)) as { staff_id?: unknown; enabled?: unknown } | null;
    const staffId = body?.staff_id;
    const enabled = body?.enabled;
    if (!isUuid(serviceId) || typeof staffId !== 'string' || !isUuid(staffId) || typeof enabled !== 'boolean') {
        return createErrorResponse('validation', M['server.common.validationError'], undefined, 400);
    }

    const admin = getServiceClient();
    const [service, master] = await Promise.all([
        admin.from('services').select('id, branch_id').eq('id', serviceId).eq('biz_id', bizId).maybeSingle(),
        admin.from('staff').select('id, branch_id, is_active').eq('id', staffId).eq('biz_id', bizId).maybeSingle(),
    ]);
    if (service.error || master.error) return failed(service.error ?? master.error);
    if (!service.data) return createErrorResponse('not_found', M['server.common.notFound'], undefined, 404);
    if (!master.data) return createErrorResponse('not_found', M['server.common.notFound'], undefined, 404);

    if (enabled) {
        if (!master.data.is_active || master.data.branch_id !== service.data.branch_id) {
            return createErrorResponse('conflict', M['server.common.staffNotInServiceBranch'], { code: 'STAFF_NOT_IN_BRANCH' }, 409);
        }
        const { error } = await admin.from('service_staff')
            .upsert({ service_id: serviceId, staff_id: staffId, is_active: true }, { onConflict: 'service_id,staff_id' });
        if (error) return failed(error);
    } else {
        const { error } = await admin.from('service_staff').delete().eq('service_id', serviceId).eq('staff_id', staffId);
        if (error) return failed(error);
    }
    return createSuccessResponse({ enabled });
}

function failed(error: unknown): NextResponse {
    logError('ServiceMaster', 'Service master write failed', error);
    return createErrorResponse('internal', M['server.common.saveFailed'], undefined, 500);
}
