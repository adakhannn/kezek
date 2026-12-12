import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientNoteDeleteHttp } from '@/lib/clientCard/clientCardHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Delete a client note (client card step 2); contract in docs/api/BUSINESS_WORKFLOWS.md.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessClientNoteDelete', () => runClientNoteDeleteHttp(req)),
        '/api/dashboard/clients/notes/delete',
    );
}
