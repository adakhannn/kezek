import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientPinnedHttp } from '@/lib/clientCard/clientCardHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// «Важно» notes of the clients of a page of bookings (client card step 2); contract in docs/api/BUSINESS_WORKFLOWS.md.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessClientPinned', () => runClientPinnedHttp(req)),
        '/api/dashboard/clients/pinned',
    );
}
