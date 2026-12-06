import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runRevertVisitPackageUseHttp } from '@/lib/finance/visitPackageFinanceService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Undoes a wrongly debited package visit, with a reason (managers). */
export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('VisitPackageRevert', async () => runRevertVisitPackageUseHttp(req, context)),
        '/api/dashboard/visit-packages/uses/[id]/revert',
    );
}
