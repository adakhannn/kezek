export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBillingBuyerHttp } from '@/lib/billing/billingDashboardHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** Owner: buyer details for invoices (legal name, 14-digit INN, address). */
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.authenticatedIngress, () =>
        withErrorHandler('BillingBuyer', async () => runBillingBuyerHttp(req)),
        '/api/dashboard/billing/buyer',
    );
}
