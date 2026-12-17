export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runBranchClosuresHttp } from '@/lib/scheduling/branchClosuresHttp';

/** The dates branches are closed for: the list, closing one or all branches, opening them again. */
export async function GET(req: Request) {
    return withErrorHandler('BranchClosures', async () => runBranchClosuresHttp(req));
}

export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BranchClosures', async () => runBranchClosuresHttp(req)), '/api/branches/closures');
}

export async function PATCH(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BranchClosures', async () => runBranchClosuresHttp(req)), '/api/branches/closures');
}
