export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingRejectHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: rejects a reported payment with a reason. */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('AdminBillingReject', async () => runAdminBillingRejectHttp(req, context));
}
