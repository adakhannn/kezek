import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runRevertPromotionUseHttp } from '@/lib/promotionRevertService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Undoes a wrongly applied promotion on a booking, with a reason (managers; open shift only). */
export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('PromotionRevert', async () => runRevertPromotionUseHttp(req, context)),
        '/api/dashboard/bookings/[id]/promotion/revert',
    );
}
