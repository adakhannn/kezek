import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runDeskDayHttp } from '@/lib/reception/ownerHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('ReceptionOwnerDay', () => runDeskDayHttp(req)), '/api/dashboard/reception/day');
}
