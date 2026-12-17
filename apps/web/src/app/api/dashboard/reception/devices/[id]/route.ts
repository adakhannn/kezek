import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runDeskDeviceHttp } from '@/lib/reception/ownerHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('ReceptionDevice', () => runDeskDeviceHttp(req, context)), '/api/dashboard/reception/devices/[id]');
}
