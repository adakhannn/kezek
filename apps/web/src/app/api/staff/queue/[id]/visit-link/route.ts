import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runStaffVisitLinkHttp } from '@/lib/walkInQueue/walkInQueueHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The QR of a visit (docs/WALK_IN_QUEUE.md §17); contract in docs/api.
export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('StaffVisitLink', () => runStaffVisitLinkHttp(req, context)), '/api/staff/queue/[id]/visit-link');
}
