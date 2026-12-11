import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBusinessClientsHttp } from '@/lib/clientCard/clientCardHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// «Клиенты» of a business (client card step 1); contract in docs/api/BUSINESS_WORKFLOWS.md.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessClientsPage', () => runBusinessClientsHttp(req)),
        '/api/dashboard/clients',
    );
}
