export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingSettingsGetHttp, runAdminBillingSettingsPutHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: seller details, tax profile, offer version and day counts. */
export async function GET() {
    return withErrorHandler('AdminBillingSettings', async () => runAdminBillingSettingsGetHttp());
}
export async function PUT(req: Request) {
    return withErrorHandler('AdminBillingSettings', async () => runAdminBillingSettingsPutHttp(req));
}
