import type { BookingCancelSettingDto } from '@shared-client/types';
import type { NextResponse } from 'next/server';
import { z } from 'zod';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { accessCheckUnavailableResponse } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse, reportDatabaseError } from '@/lib/apiErrorHandler';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers } from '@/lib/authBiz';
import { BizAccessError } from '@/lib/authDiagnostics';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * «Кто может отменять записи клиентов» (businesses.booking_cancel_by, docs/BOOKING_CANCELLATION.md): every manager
 * reads it, only the owner changes it (the database command checks again). A platform admin reads it only.
 */
const bodySchema = z.object({ cancel_by: z.enum(['managers', 'masters']) }).strict();

const ownerOnly = () => createErrorResponse('forbidden', serverBookingRu['server.booking.cancelSettingOwnerOnly'], undefined, 403);

type Scope = { bizId: string; userId: string; canEdit: boolean; admin: ReturnType<typeof getServiceClient> };

async function resolveScope(req: Request): Promise<Scope | NextResponse> {
    let manager: Awaited<ReturnType<typeof getBizContextForManagers>>;
    try {
        manager = await getBizContextForManagers();
    } catch (error) {
        if (!(error instanceof BizAccessError)) throw error;
        if (error.code === 'NOT_AUTHENTICATED') return createErrorResponse('auth', serverCommonRu['server.common.notAuthorized'], undefined, 401);
        if (error.code === 'SERVICE_UNAVAILABLE') return accessCheckUnavailableResponse();
        return createErrorResponse('forbidden', serverCommonRu['server.common.noBusinessAccess'], undefined, 403);
    }
    const mismatch = businessMismatchResponse(req, manager.bizId);
    if (mismatch) return mismatch;
    const admin = getServiceClient();
    try {
        return { bizId: manager.bizId, userId: manager.userId, admin, canEdit: await isBusinessOwner({ admin, userId: manager.userId, bizId: manager.bizId }) };
    } catch {
        return accessCheckUnavailableResponse();
    }
}

const answer = (cancelBy: unknown, canEdit: boolean) => createSuccessResponse(undefined, {
    cancel_by: cancelBy === 'masters' ? 'masters' : 'managers', can_edit: canEdit,
} satisfies BookingCancelSettingDto);

export async function runBookingCancelSettingReadHttp(req: Request): Promise<NextResponse> {
    const scope = await resolveScope(req);
    if (scope instanceof Response) return scope;
    const { data, error } = await scope.admin.from('businesses').select('booking_cancel_by').eq('id', scope.bizId).maybeSingle();
    if (error || !data) {
        return createErrorResponse('internal', reportDatabaseError('BookingCancelSetting', error, serverCommonRu['server.common.loadFailed']), undefined, 500);
    }
    return answer(data.booking_cancel_by, scope.canEdit);
}

export async function runBookingCancelSettingWriteHttp(req: Request): Promise<NextResponse> {
    const scope = await resolveScope(req);
    if (scope instanceof Response) return scope;
    if (!scope.canEdit) return ownerOnly();
    const parsed = bodySchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) return createErrorResponse('validation', serverCommonRu['server.common.validationError'], undefined, 400);
    const { data, error } = await scope.admin.rpc('set_booking_cancel_by', { p_biz_id: scope.bizId, p_actor_id: scope.userId, p_value: parsed.data.cancel_by });
    if (error) {
        if (error.message === 'BOOKING_SETTING_OWNER_ONLY') return ownerOnly();
        return createErrorResponse('internal', reportDatabaseError('BookingCancelSetting', error, serverCommonRu['server.common.saveFailed']), undefined, 500);
    }
    return answer(data, true);
}
