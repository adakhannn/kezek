import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientsImportHttp } from '@/lib/clientCard/clientCardHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Loads the owner's client list from a file (audit P14); contract in docs/api/BUSINESS_WORKFLOWS.md.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessClientsImport', () => runClientsImportHttp(req)),
        '/api/dashboard/clients/import',
    );
}
