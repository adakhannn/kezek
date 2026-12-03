export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminRankingsHttp } from '@/lib/rankings/rankingsHttpService';

/** Super admin: the masters ranking configuration and the computed snapshots. */
export async function GET() {
    return withErrorHandler('AdminRankings', async () => runAdminRankingsHttp());
}
