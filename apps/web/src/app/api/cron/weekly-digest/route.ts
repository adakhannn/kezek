export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runWeeklyDigestCronHttp } from '@/lib/weeklyDigest/weeklyDigestHttpService';

/**
 * GET /api/cron/weekly-digest
 * Hourly (pg_cron, Vercel daily as the fallback): builds the weekly owner digest of every business whose local time is
 * Monday 08:00–08:59 and delivers due digests (docs/digest/WEEKLY_DIGEST.md).
 */
export async function GET(req: Request) {
    return withErrorHandler('WeeklyDigestCron', () => runWeeklyDigestCronHttp(req));
}
