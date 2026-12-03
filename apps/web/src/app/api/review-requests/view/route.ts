export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runReviewRequestViewHttp } from '@/lib/reviewRequests/reviewRequestHttpService';

/** Anonymous, per address: the review page and the app's review screen read a link (docs/REVIEW_REQUESTS.md). */
const REVIEW_VIEW_LIMIT = { ...RateLimitConfigs.public, maxRequests: 60 };

export async function POST(req: Request) {
    return withRateLimit(req, REVIEW_VIEW_LIMIT, () =>
        withErrorHandler('ReviewRequestView', async () => runReviewRequestViewHttp(req)),
        '/api/review-requests/view',
    );
}
