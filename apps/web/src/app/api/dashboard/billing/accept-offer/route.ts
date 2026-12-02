export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBillingAcceptOfferHttp } from '@/lib/billing/billingDashboardHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** Owner: accepts the current offer version (stores IP and user agent). */
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.authenticatedIngress, () =>
        withErrorHandler('BillingAcceptOffer', async () => runBillingAcceptOfferHttp(req)),
        '/api/dashboard/billing/accept-offer',
    );
}
