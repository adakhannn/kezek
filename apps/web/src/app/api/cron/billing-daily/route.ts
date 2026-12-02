export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBillingDailyCronHttp } from '@/lib/billing/billingCronService';

/**
 * GET /api/cron/billing-daily
 * Daily tariff pass: trial, period and grace transitions, renewal invoices and owner reminders.
 */
export async function GET(req: Request) {
    return withErrorHandler('BillingDaily', () => runBillingDailyCronHttp(req));
}
