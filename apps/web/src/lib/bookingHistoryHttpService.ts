import type { NextResponse } from 'next/server';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse, createSuccessResponse, reportDatabaseError } from '@/lib/apiErrorHandler';
import { readBookingHistory } from '@/lib/bookingHistoryService';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';

/** GET /api/bookings/[id]/history: the site's cookie or the app's Bearer token; someone else's booking is «not found». */
export async function runBookingHistoryHttp(req: Request, context: unknown): Promise<NextResponse> {
    const bookingId = await getRouteParamUuid(context, 'id');
    const auth = await resolveRequestAuthContext(req, 'BookingHistory');
    if (auth instanceof Response) return auth as NextResponse;
    try {
        const history = await readBookingHistory(getServiceClient(), bookingId, auth.user.id);
        return history
            ? createSuccessResponse(history)
            : createErrorResponse('not_found', 'Бронирование не найдено', undefined, 404);
    } catch (error) {
        return createErrorResponse('internal', reportDatabaseError('BookingHistory', error, serverCommonRu['server.common.loadFailed']), undefined, 500);
    }
}
