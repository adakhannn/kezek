export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingLaunchHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: launches tariffs (idempotent; 90-day Salon trial for existing businesses). */
export async function POST(req: Request) {
    return withErrorHandler('AdminBillingLaunch', async () => runAdminBillingLaunchHttp(req));
}
