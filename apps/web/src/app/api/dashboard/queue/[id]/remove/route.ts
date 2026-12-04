import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runReceptionQueueActionHttp } from '@/lib/walkInQueue/walkInQueueHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Walk-in queue (docs/WALK_IN_QUEUE.md §10); contract in docs/api.
export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('DashboardQueueAction', () => runReceptionQueueActionHttp(req, context, 'remove')), '/api/dashboard/queue/[id]/remove');
}
