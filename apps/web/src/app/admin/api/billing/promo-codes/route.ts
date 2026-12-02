export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingPromoCodesGetHttp, runAdminBillingPromoCodesPostHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: promo codes. */
export async function GET() {
    return withErrorHandler('AdminBillingPromoCodes', async () => runAdminBillingPromoCodesGetHttp());
}
export async function POST(req: Request) {
    return withErrorHandler('AdminBillingPromoCodes', async () => runAdminBillingPromoCodesPostHttp(req));
}
