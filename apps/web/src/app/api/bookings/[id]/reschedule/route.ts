export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBookingRescheduleHttp } from '@/lib/bookingRescheduleHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export async function POST(req: Request, context: unknown) {
    return withRateLimit(
        req,
        // Signed-in client: per session, address backstop ×20 (package 3B).
        { ...RateLimitConfigs.public, perSession: true },
        () => withErrorHandler('BookingReschedule', async () => runBookingRescheduleHttp(req, context)),
        '/api/bookings/[id]/reschedule',
    );
}
