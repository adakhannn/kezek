export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBranchesMapHttp } from '@/lib/branchesMapHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export async function GET(req: Request) {
    return withRateLimit(
        req,
        // Anonymous catalogue read: one CGNAT address carries many people (package 3B).
        RateLimitConfigs.publicRead,
        () =>
            withErrorHandler('BranchesMap', async () => runBranchesMapHttp(req)),
        "/api/branches/map",
    );
}
