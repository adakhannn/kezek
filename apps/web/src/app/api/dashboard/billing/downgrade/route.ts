export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBillingDowngradeHttp } from '@/lib/billing/billingDashboardHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** Owner: a cheaper plan from the next period ({ plan_code: null } clears it). */
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.authenticatedIngress, () =>
        withErrorHandler('BillingDowngrade', async () => runBillingDowngradeHttp(req)),
        '/api/dashboard/billing/downgrade',
    );
}
