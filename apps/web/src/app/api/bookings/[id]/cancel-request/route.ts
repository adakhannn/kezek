export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runCancelRequestHttp } from '@/lib/bookingCancelRequestHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** «Не смогу принять»: the master asks or withdraws, a manager declines or accepts (docs/BOOKING_CANCELLATION.md). */
export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BookingCancelRequest', async () => runCancelRequestHttp(req, context)),
    '/api/bookings/[id]/cancel-request');
}
