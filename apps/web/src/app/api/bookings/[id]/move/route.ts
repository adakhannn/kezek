export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBookingMoveHttp, runBookingMoveOptionsHttp } from '@/lib/bookingMoveHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** The team moves a client's booking to another time or master (docs/BOOKING_CANCELLATION.md). */
export async function GET(req: Request, context: unknown) {
    // Every tapped day is a read: a wider budget than the moves (the limiter counts each method apart).
    return withRateLimit(req, { ...RateLimitConfigs.normal, maxRequests: 90 }, () =>
        withErrorHandler('BookingMoveOptions', async () => runBookingMoveOptionsHttp(req, context)),
    '/api/bookings/[id]/move');
}

export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BookingMove', async () => runBookingMoveHttp(req, context)),
    '/api/bookings/[id]/move');
}
