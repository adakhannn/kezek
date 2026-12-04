import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runQueueAvailabilityHttp } from '@/lib/walkInQueue/walkInQueueHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Walk-in queue (docs/WALK_IN_QUEUE.md §10); contract in docs/api.
export async function GET(req: Request) {
    return withRateLimit(req, RateLimitConfigs.publicRead, () =>
        withErrorHandler('QueueAvailability', () => runQueueAvailabilityHttp(req)), '/api/queue/availability');
}
