import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientUnmergeHttp } from '@/lib/clientCard/clientCardHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Unmerges a merged guest card (client card step 3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessClientUnmerge', () => runClientUnmergeHttp(req)),
        '/api/dashboard/clients/unmerge',
    );
}
