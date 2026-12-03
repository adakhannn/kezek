export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runReviewRequestOptOutHttp } from '@/lib/reviewRequests/reviewRequestHttpService';

/** «Больше не присылать» of a review link (docs/REVIEW_REQUESTS.md); anonymous, per address, 10 a minute. */
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.public, () =>
        withErrorHandler('ReviewRequestOptOut', async () => runReviewRequestOptOutHttp(req)),
        '/api/review-requests/opt-out',
    );
}
