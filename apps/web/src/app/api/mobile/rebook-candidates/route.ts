export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runRebookCandidatesHttp } from '@/lib/rebookCandidatesHttpService';

export async function GET(req: Request) {
    return withRateLimit(
        req,
        RateLimitConfigs.normal,
        () => withErrorHandler('MobileRebookCandidates', async () => runRebookCandidatesHttp(req)),
        '/api/mobile/rebook-candidates',
    );
}
