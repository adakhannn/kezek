export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminRankingConfigHttp } from '@/lib/rankings/rankingsHttpService';

/** Super admin: the masters ranking thresholds (ranking_config). */
export async function POST(req: Request) {
    return withErrorHandler('AdminRankingConfig', async () => runAdminRankingConfigHttp(req));
}
