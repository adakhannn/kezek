export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingSubscriptionsHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: subscriptions (filters status, pending, q) and payments waiting for a decision. */
export async function GET(req: Request) {
    return withErrorHandler('AdminBillingSubscriptions', async () => runAdminBillingSubscriptionsHttp(req));
}
