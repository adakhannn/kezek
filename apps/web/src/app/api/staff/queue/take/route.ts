import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runStaffQueueTakeHttp } from '@/lib/walkInQueue/walkInQueueHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// «Принять клиента» (docs/WALK_IN_QUEUE.md §17); contract in docs/api.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('StaffQueueTake', () => runStaffQueueTakeHttp(req)), '/api/staff/queue/take');
}
