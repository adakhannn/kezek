export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingPlansGetHttp, runAdminBillingPlansPutHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: the plan catalog. */
export async function GET() {
    return withErrorHandler('AdminBillingPlans', async () => runAdminBillingPlansGetHttp());
}
export async function PUT(req: Request) {
    return withErrorHandler('AdminBillingPlans', async () => runAdminBillingPlansPutHttp(req));
}
