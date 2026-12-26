import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withPolledRateLimit } from '@/lib/rateLimit';
import { runQueueMyHttp } from '@/lib/walkInQueue/walkInQueueHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Walk-in queue (docs/WALK_IN_QUEUE.md §10); contract in docs/api. An open page asks every 15 seconds.
export async function GET(req: Request) {
    return withPolledRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('QueueMy', () => runQueueMyHttp(req)), '/api/queue/my');
}
