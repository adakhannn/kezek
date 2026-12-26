import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withPolledRateLimit, withRateLimit } from '@/lib/rateLimit';
import { runStaffQueueAddHttp, runStaffQueueHttp } from '@/lib/walkInQueue/walkInQueueHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Walk-in queue (docs/WALK_IN_QUEUE.md §10); contract in docs/api. An open page asks every 15 seconds.
export async function GET(req: Request) {
    return withPolledRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('StaffQueue', () => runStaffQueueHttp(req)), '/api/staff/queue');
}

// Walk-in queue (docs/WALK_IN_QUEUE.md §10); contract in docs/api.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('StaffQueueAdd', () => runStaffQueueAddHttp(req)), '/api/staff/queue');
}
