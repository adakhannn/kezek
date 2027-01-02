import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runVisitClaimHttp } from '@/lib/walkInQueue/walkInQueueHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The client takes the visit of the QR (docs/WALK_IN_QUEUE.md §17); contract in docs/api.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('VisitClaim', () => runVisitClaimHttp(req)), '/api/visit/claim');
}
