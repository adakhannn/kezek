import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientNoteUpdateHttp } from '@/lib/clientCard/clientCardHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Edit a client note with the version the editor saw (client card step 2); contract in docs/api/BUSINESS_WORKFLOWS.md.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessClientNoteUpdate', () => runClientNoteUpdateHttp(req)),
        '/api/dashboard/clients/notes/update',
    );
}
