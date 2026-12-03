export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runAdminRankingComputeHttp } from '@/lib/rankings/rankingsHttpService';

/** Super admin: compute a finished period, or recompute a frozen snapshot with force: true. */
export async function POST(req: Request) {
    return withErrorHandler('AdminRankingCompute', async () => runAdminRankingComputeHttp(req));
}
