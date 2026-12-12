import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runReportsHttp } from '@/lib/reports/reportsHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: Request) {
    return withErrorHandler('BusinessReports', async () => runReportsHttp(req));
}
