export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBillingInvoiceHttp } from '@/lib/billing/billingDashboardHttpService';

/** The printable data of one invoice of the current business. */
export async function GET(_req: Request, context: unknown) {
    return withErrorHandler('BillingInvoice', async () => runBillingInvoiceHttp(context));
}
