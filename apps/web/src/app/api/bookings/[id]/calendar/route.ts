export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBookingCalendarHttp } from '@/lib/bookingCalendarHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export async function GET(req: Request, context: unknown) {
    return withRateLimit(
        req,
        RateLimitConfigs.publicRead,
        () => withErrorHandler('BookingCalendar', async () => runBookingCalendarHttp(req, context)),
        '/api/bookings/[id]/calendar',
    );
}
