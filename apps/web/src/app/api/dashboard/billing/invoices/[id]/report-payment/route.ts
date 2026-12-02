export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBillingReportPaymentHttp } from '@/lib/billing/billingDashboardHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** Owner or manager: reports a payment of an open invoice, optionally with a receipt. */
export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.authenticatedIngress, () =>
        withErrorHandler('BillingReportPayment', async () => runBillingReportPaymentHttp(req, context)),
        '/api/dashboard/billing/invoices/[id]/report-payment',
    );
}
