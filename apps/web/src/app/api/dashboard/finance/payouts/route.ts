import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBusinessPayoutsHttp } from '@/lib/finance/payoutsService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Accrued, paid and to pay for every master of the business (managers). */
export async function GET(req: Request) {
    return withErrorHandler('BusinessPayouts', async () => runBusinessPayoutsHttp(req));
}
