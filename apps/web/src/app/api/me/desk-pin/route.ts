import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runSetDeskPinHttp } from '@/lib/reception/ownerHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PUT(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('DeskPin', () => runSetDeskPinHttp(req)), '/api/me/desk-pin');
}
