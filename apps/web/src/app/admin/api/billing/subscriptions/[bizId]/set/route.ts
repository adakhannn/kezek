export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingSetSubscriptionHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: manual plan, status and period change with a reason. */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('AdminBillingSetSubscription', async () => runAdminBillingSetSubscriptionHttp(req, context));
}
