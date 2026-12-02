export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminBillingExportHttp } from '@/lib/billing/billingAdminHttpService';

/** Super admin: CSV of invoices or payments for the accountant. */
export async function GET(req: Request) {
    return withErrorHandler('AdminBillingExport', async () => runAdminBillingExportHttp(req));
}
