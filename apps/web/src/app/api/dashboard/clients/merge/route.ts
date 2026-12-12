import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientMergeHttp } from '@/lib/clientCard/clientCardHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Merges a guest card into another card of the business (client card step 3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessClientMerge', () => runClientMergeHttp(req)),
        '/api/dashboard/clients/merge',
    );
}
