import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientDeleteGuestDataHttp } from '@/lib/clientCard/clientCardHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Deletes a guest's data in the business on their request (client card step 3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessClientDeleteGuestData', () => runClientDeleteGuestDataHttp(req)),
        '/api/dashboard/clients/delete-guest-data',
    );
}
