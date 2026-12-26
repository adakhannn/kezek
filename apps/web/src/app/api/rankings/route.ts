export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runRankingTopHttp } from '@/lib/rankings/rankingsHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** Public top-10 masters of a month or year, city and specialty (docs/RATINGS_V2.md §3). */
export async function GET(req: Request) {
    return withRateLimit(req, RateLimitConfigs.publicRead, () =>
        withErrorHandler('RankingsTop', async () => runRankingTopHttp(req)),
        '/api/rankings',
    );
}
