export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingEsfHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: records the ESF number of a paid invoice. */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('AdminBillingEsf', async () => runAdminBillingEsfHttp(req, context));
}
