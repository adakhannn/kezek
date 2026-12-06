import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runVisitPackageFinanceHttp } from '@/lib/finance/visitPackageFinanceService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Package sales, visits and the advance still owed for a period (managers). */
export async function GET(req: Request) {
    return withErrorHandler('VisitPackageFinance', async () => runVisitPackageFinanceHttp(req));
}
