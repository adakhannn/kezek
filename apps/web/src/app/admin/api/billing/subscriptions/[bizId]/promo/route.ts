export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingPromoHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: attaches or detaches a promo code. */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('AdminBillingPromo', async () => runAdminBillingPromoHttp(req, context));
}
