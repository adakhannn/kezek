import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runWeeklyDigestReadHttp, runWeeklyDigestWriteHttp } from '@/lib/weeklyDigest/weeklyDigestHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «Итоги недели»: the latest weekly digest and its e-mail and push settings (docs/digest/WEEKLY_DIGEST.md). */
export async function GET(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('WeeklyDigest', async () => runWeeklyDigestReadHttp(req)),
    '/api/dashboard/weekly-digest');
}

export async function PUT(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('WeeklyDigest', async () => runWeeklyDigestWriteHttp(req)),
    '/api/dashboard/weekly-digest');
}
