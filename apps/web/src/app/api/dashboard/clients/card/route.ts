import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBusinessClientCardHttp } from '@/lib/clientCard/clientCardHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// The card of one client of a business (client card step 1); contract in docs/api/BUSINESS_WORKFLOWS.md.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessClientCard', () => runBusinessClientCardHttp(req)),
        '/api/dashboard/clients/card',
    );
}
