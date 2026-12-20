import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { createReviewLinkOnSite } from '@/lib/reviewRequests/reviewLinkOnSite';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';

/** POST /api/bookings/[id]/review-link: the review link of a visit done, for a QR the master shows (audit P28). */
export async function runReviewLinkHttp(req: Request, context: unknown): Promise<NextResponse> {
    const bookingId = await getRouteParamUuid(context, 'id');
    const auth = await resolveRequestAuthContext(req, 'BookingsReviewLink');
    if (auth instanceof NextResponse) return auth;
    const result = await createReviewLinkOnSite(getServiceClient(), bookingId, auth.user.id);
    if (result.ok) return createSuccessResponse({ url: result.url, expiresAt: result.expiresAt });
    switch (result.reason) {
        case 'not_found': return createErrorResponse('not_found', 'Бронирование не найдено', undefined, 404);
        case 'forbidden': return createErrorResponse('forbidden', 'Доступ запрещен', undefined, 403);
        case 'not_paid': return createErrorResponse('conflict', 'Попросить отзыв можно после того, как визит отмечен выполненным', undefined, 409);
        case 'reviewed': return createErrorResponse('conflict', 'Клиент уже оставил отзыв об этом визите', undefined, 409);
        default: return createErrorResponse('rate_limit', 'Ссылок на отзыв для этого визита уже слишком много', undefined, 429);
    }
}
