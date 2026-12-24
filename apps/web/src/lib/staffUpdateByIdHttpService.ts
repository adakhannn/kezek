import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getBizContextForManagers } from '@/lib/authBiz';
import { logError } from '@/lib/log';
import { getRouteParamUuid } from '@/lib/routeParams';
import { runStaffUpdateById } from '@/lib/staffUpdateByIdService';
import { getServiceClient } from '@/lib/supabaseService';

type Body = {
    full_name: string;
    email?: string | null;
    phone?: string | null;
    branch_id: string;
    is_active: boolean;
    percent_master?: number;
    percent_salon?: number;
    hourly_rate?: number | null;
    walk_in_enabled?: boolean;
};

export async function runStaffUpdateByIdHttp(
    req: Request,
    context: unknown,
): Promise<NextResponse> {
    const staffId = await getRouteParamUuid(context, 'id');
    const { bizId, userId, supabase } = await getBizContextForManagers();
    const admin = getServiceClient();

    let body: Body;
    try {
        body = await req.json();
    } catch (error) {
        logError('StaffUpdate', 'Error parsing JSON', error);
        return createErrorResponse('validation', 'Неверный формат JSON', undefined, 400);
    }

    const result = await runStaffUpdateById({
        admin,
        staffId,
        bizId,
        userId,
        actor: { userId, supabase },
        body,
    });

    if (!result.ok) {
        return createErrorResponse(result.error, result.message, result.details, result.status);
    }

    return createSuccessResponse(result.data);
}
