export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBillingOnlineStaffHttp } from '@/lib/billing/billingDashboardHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** Owner: which masters keep online booking when the business has more than the plan allows. */
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.authenticatedIngress, () =>
        withErrorHandler('BillingOnlineStaff', async () => runBillingOnlineStaffHttp(req)),
        '/api/dashboard/billing/online-staff',
    );
}
