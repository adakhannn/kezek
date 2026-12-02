export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingBusinessHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: the billing card of one business. */
export async function GET(_req: Request, context: unknown) {
    return withErrorHandler('AdminBillingBusiness', async () => runAdminBillingBusinessHttp(context));
}
