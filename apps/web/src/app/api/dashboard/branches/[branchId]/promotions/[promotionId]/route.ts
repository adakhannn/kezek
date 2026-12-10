import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runDeleteBranchPromotionHttp, runUpdateBranchPromotionHttp } from '@/lib/branchPromotionHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function PATCH(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BranchPromotion', async () => runUpdateBranchPromotionHttp(req, context)),
        "/api/dashboard/branches/[branchId]/promotions/[promotionId]",
    );
}

export async function DELETE(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BranchPromotion', async () => runDeleteBranchPromotionHttp(req, context)),
        "/api/dashboard/branches/[branchId]/promotions/[promotionId]",
    );
}
