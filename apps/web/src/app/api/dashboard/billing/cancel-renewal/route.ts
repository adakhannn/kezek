export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBillingRenewalHttp } from '@/lib/billing/billingDashboardHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** Owner or super admin: the paid period runs out and the business moves to Start. */
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.authenticatedIngress, () =>
        withErrorHandler('BillingCancelRenewal', async () => runBillingRenewalHttp(req, true)),
        '/api/dashboard/billing/cancel-renewal',
    );
}
