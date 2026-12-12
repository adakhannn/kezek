import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runClientAuditHttp } from '@/lib/clientCard/clientCardHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// The journal of a client's notes (client card step 2); contract in docs/api/BUSINESS_WORKFLOWS.md.
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessClientAudit', () => runClientAuditHttp(req)),
        '/api/dashboard/clients/audit',
    );
}
