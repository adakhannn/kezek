export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runGuestCancelHttp } from '@/lib/guestCancelHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export async function POST(req: Request, context: unknown) {
    return withRateLimit(
        req,
        RateLimitConfigs.normal,
        () => withErrorHandler('BookingsGuestCancel', async () => runGuestCancelHttp(req, context)),
        '/api/bookings/[id]/guest-cancel',
    );
}
