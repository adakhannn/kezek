export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingConfirmHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: confirms a reported payment and applies the period. */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('AdminBillingConfirm', async () => runAdminBillingConfirmHttp(req, context));
}
