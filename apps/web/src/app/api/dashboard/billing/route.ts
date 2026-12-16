export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBillingOverviewHttp } from '@/lib/billing/billingDashboardHttpService';

/** The plan, limits, usage, plans, invoices and payments of the current business (owner and managers). */
export async function GET(req: Request) {
    return withErrorHandler('BillingOverview', async () => runBillingOverviewHttp(req));
}
