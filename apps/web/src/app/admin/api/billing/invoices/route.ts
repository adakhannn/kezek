export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingInvoiceHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: issues an invoice for a business, optionally with a promo code. */
export async function POST(req: Request) {
    return withErrorHandler('AdminBillingInvoice', async () => runAdminBillingInvoiceHttp(req));
}
