import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runWeeklyDigestReadHttp, runWeeklyDigestWriteHttp } from '@/lib/weeklyDigest/weeklyDigestHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «Итоги недели»: the latest weekly digest and the «Итоги недели на почту» setting (docs/digest/WEEKLY_DIGEST.md). */
export async function GET(req: Request) {
    return withErrorHandler('WeeklyDigest', async () => runWeeklyDigestReadHttp(req));
}

export async function PUT(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('WeeklyDigest', async () => runWeeklyDigestWriteHttp(req)),
    '/api/dashboard/weekly-digest');
}
