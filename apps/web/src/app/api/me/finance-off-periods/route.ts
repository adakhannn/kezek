import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runFinanceOffPeriodsHttp } from '@/lib/sections/sectionsHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The days without amounts inside a report's period (docs/BUSINESS_SECTIONS.md); every screen with sums reads it. */
export async function GET(req: Request) {
    return withErrorHandler('FinanceOffPeriods', async () => runFinanceOffPeriodsHttp(req));
}
