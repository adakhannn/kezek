import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { createGuestTelegramLink } from '@/lib/guestTelegramReminders';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';

/** POST /api/bookings/[id]/telegram-reminders: a t.me link that sends a guest booking's messages to Telegram (P10a). */
export async function runGuestTelegramRemindersHttp(_req: Request, context: unknown): Promise<NextResponse> {
    const bookingId = await getRouteParamUuid(context, 'id');
    const result = await createGuestTelegramLink(getServiceClient(), bookingId);
    if (!result.ok) {
        return result.reason === 'not_found'
            ? createErrorResponse('not_found', 'Бронирование не найдено', undefined, 404)
            : createErrorResponse('conflict', 'Напоминания в Telegram для этой записи недоступны', undefined, 409);
    }
    return createSuccessResponse({ url: result.url, linked: result.linked });
}
