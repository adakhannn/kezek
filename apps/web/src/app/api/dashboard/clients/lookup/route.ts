import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientLookupHttp } from '@/lib/clientCard/clientCardHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// «Из базы» at the reception and the queue: the business's clients (client card step 3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessClientLookup', () => runClientLookupHttp(req)),
        '/api/dashboard/clients/lookup',
    );
}
