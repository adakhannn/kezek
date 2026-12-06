import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runMyPayoutsHttp } from '@/lib/finance/payoutsService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The signed-in master's own payouts and totals for a period. */
export async function GET(req: Request) {
    return withErrorHandler('StaffPayouts', async () => runMyPayoutsHttp(req));
}
