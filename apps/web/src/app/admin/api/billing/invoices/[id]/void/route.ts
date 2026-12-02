export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingVoidHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: voids an issued invoice (the number stays used). */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('AdminBillingVoid', async () => runAdminBillingVoidHttp(req, context));
}
