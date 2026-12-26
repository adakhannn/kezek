export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runRankingPeriodsHttp } from '@/lib/rankings/rankingsHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** Public: the computed ranking periods and, per city, the specialties with a published top. */
export async function GET(req: Request) {
    return withRateLimit(req, RateLimitConfigs.publicRead, () =>
        withErrorHandler('RankingsPeriods', async () => runRankingPeriodsHttp()),
        '/api/rankings/periods',
    );
}
