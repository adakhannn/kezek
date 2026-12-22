import { NextResponse } from 'next/server';

import { createErrorResponse, DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import { bookingCalendarIcs, fitsCalendar } from '@/lib/bookingCalendar';
import { getRouteParamUuid } from '@/lib/routeParams';
import { requestLocale } from '@/lib/serverMessages';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';

/**
 * GET /api/bookings/[id]/calendar: the visit as an iCalendar file, «Добавить в календарь» on the booking page. The id is
 * the key, as for the page itself (the same public receipt, read as an anonymous visitor).
 */
export async function runBookingCalendarHttp(_req: Request, context: unknown): Promise<NextResponse> {
    const bookingId = await getRouteParamUuid(context, 'id');
    const { data, error } = await createSupabaseAnonClient().rpc('booking_receipt_public', { p_id: bookingId });
    if (error) return createErrorResponse('internal', reportDatabaseError('BookingCalendar', error, DATABASE_FAILURE_MESSAGES.load), undefined, 500);
    const row = data?.[0];
    if (!row) return createErrorResponse('not_found', 'Бронирование не найдено', undefined, 404);
    const origin = getPublicSiteOrigin();
    // A person opened the file from a page that is out of date: the booking page says what happened to the visit.
    if (!fitsCalendar(row.status)) return NextResponse.redirect(`${origin}/booking/${bookingId}`, 303);
    return new NextResponse(bookingCalendarIcs(row, { locale: await requestLocale(), origin }), {
        headers: {
            'Content-Type': 'text/calendar; charset=utf-8; method=PUBLISH',
            // Inline: an iPhone offers to add the event at once instead of saving a file.
            'Content-Disposition': 'inline; filename="kezek.ics"',
            'Cache-Control': 'private, no-store',
        },
    });
}
