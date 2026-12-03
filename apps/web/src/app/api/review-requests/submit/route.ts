export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runReviewRequestSubmitHttp } from '@/lib/reviewRequests/reviewRequestHttpService';

/** Anonymous, per address, 10 a minute: one review per link anyway (docs/REVIEW_REQUESTS.md). */
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.public, () =>
        withErrorHandler('ReviewRequestSubmit', async () => runReviewRequestSubmitHttp(req)),
        '/api/review-requests/submit',
    );
}
