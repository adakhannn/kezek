export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runReviewLinkHttp } from '@/lib/reviewRequests/reviewLinkHttpService';

export async function POST(req: Request, context: unknown) {
    return withRateLimit(
        req,
        RateLimitConfigs.normal,
        () => withErrorHandler('BookingsReviewLink', async () => runReviewLinkHttp(req, context)),
        '/api/bookings/[id]/review-link',
    );
}
