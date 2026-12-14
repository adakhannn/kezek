import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { getRouteParam } from '@/lib/routeParams';
import { runWeeklyDigestUnsubscribeHttp } from '@/lib/weeklyDigest/weeklyDigestHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * POST /api/weekly-digest/unsubscribe/[token]: turns «Итоги недели на почту» off for the business of the letter. The
 * page's button and the mail client's RFC 8058 one-click (List-Unsubscribe-Post) both post here; opening the link never
 * changes anything (docs/digest/WEEKLY_DIGEST.md).
 */
export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('WeeklyDigestUnsubscribe', async () => runWeeklyDigestUnsubscribeHttp(await getRouteParam(context, 'token') ?? '')),
    '/api/weekly-digest/unsubscribe/[token]');
}
