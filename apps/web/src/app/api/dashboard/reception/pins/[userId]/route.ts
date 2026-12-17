import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runDeskPinResetHttp } from '@/lib/reception/ownerHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('ReceptionPinReset', () => runDeskPinResetHttp(context)), '/api/dashboard/reception/pins/[userId]');
}
