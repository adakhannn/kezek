import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runCashReportHttp } from '@/lib/finance/cashReportService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: Request) {
    return withErrorHandler('FinanceCashReport', async () => runCashReportHttp(req));
}
