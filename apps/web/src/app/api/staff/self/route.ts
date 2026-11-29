export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runSelfStaffCardHttp } from '@/lib/staffSelfCardHttpService';

/** The owner works as a master too: creates or reactivates the owner's own staff card. */
export async function POST(req: Request) {
    return withRateLimit(
        req,
        RateLimitConfigs.normal,
        () => withErrorHandler('StaffSelfCard', () => runSelfStaffCardHttp(req)),
        '/api/staff/self',
    );
}
