export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingRefundHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: records a refund of a confirmed payment. */
export async function POST(req: Request) {
    return withErrorHandler('AdminBillingRefund', async () => runAdminBillingRefundHttp(req));
}
