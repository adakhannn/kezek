import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientNoteCreateHttp } from '@/lib/clientCard/clientCardHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// A note about a client of a business (client card step 2); contract in docs/api/BUSINESS_WORKFLOWS.md.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessClientNoteCreate', () => runClientNoteCreateHttp(req)),
        '/api/dashboard/clients/notes/create',
    );
}
