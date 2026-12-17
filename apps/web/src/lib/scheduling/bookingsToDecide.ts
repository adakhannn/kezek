import { readBookingsToDecide, type BookingsToDecide } from '@shared-client/scheduleConflicts';
import { isUuid } from '@shared-client/validation';
import type { NextResponse } from 'next/server';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse, createSuccessResponse, reportDatabaseError } from '@/lib/apiErrorHandler';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';

/** The live bookings on days their master does not work, only of the branches `actorId` manages (the database decides). */
async function loadBookingsToDecide(actorId: string, bizId: string, staffId: string | null): Promise<BookingsToDecide> {
    const { data, error } = await getServiceClient().rpc('bookings_to_decide', { p_actor: actorId, p_biz: bizId, ...(staffId ? { p_staff: staffId } : {}) });
    if (error) throw error;
    return readBookingsToDecide(data);
}

/** GET /api/bookings/to-decide?biz_id=…[&staff_id=…]: «Нужно решить», for the site's cookie and the app's Bearer token. */
export async function runBookingsToDecideHttp(req: Request): Promise<NextResponse> {
    const auth = await resolveRequestAuthContext(req, 'BookingsToDecide');
    if (auth instanceof Response) return auth as NextResponse;
    const query = new URL(req.url).searchParams;
    const bizId = query.get('biz_id') ?? '', staffId = query.get('staff_id');
    if (!isUuid(bizId) || (staffId !== null && !isUuid(staffId))) {
        return createErrorResponse('validation', serverCommonRu['server.common.validationError'], undefined, 400);
    }
    try {
        return createSuccessResponse(undefined, await loadBookingsToDecide(auth.user.id, bizId, staffId));
    } catch (error) {
        return createErrorResponse('internal', reportDatabaseError('BookingsToDecide', error, serverCommonRu['server.common.loadFailed']), undefined, 500);
    }
}
