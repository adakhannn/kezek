export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBookingCorrectionHttp } from '@/lib/bookingCorrectionHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** The owner corrects «Выполнено» to «Не пришёл» or back within a day (docs/FINANCE_RULES.md). */
export async function POST(req: Request, context: unknown) {
    // The window asks again after every typed sum: a wider budget than one command needs.
    return withRateLimit(req, { ...RateLimitConfigs.normal, maxRequests: 60 }, () =>
        withErrorHandler('BookingCorrection', async () => runBookingCorrectionHttp(req, context)),
    '/api/bookings/[id]/correct-status');
}
