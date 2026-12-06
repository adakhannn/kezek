import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runStaffPayoutCreateHttp, runStaffPayoutsListHttp } from '@/lib/finance/payoutsService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** A master's payouts and totals for a period (managers). */
export async function GET(req: Request, context: unknown) {
    return withErrorHandler('StaffPayouts', async () => runStaffPayoutsListHttp(req, context));
}

/** Records a payout, an advance or a correction (append-only). */
export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('StaffPayouts', async () => runStaffPayoutCreateHttp(req, context)),
        '/api/dashboard/staff/[id]/payouts',
    );
}
