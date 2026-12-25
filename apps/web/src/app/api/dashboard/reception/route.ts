import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runDeskOverviewHttp } from '@/lib/reception/ownerHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('ReceptionOwner', () => runDeskOverviewHttp(req)), '/api/dashboard/reception');
}
