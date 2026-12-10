import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runCancelVisitPackageHttp } from '@/lib/visitPackagesHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Cancels a package sale and refunds it, with a reason (managers; FINANCE_RULES «Пакеты визитов»). */
export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('CancelVisitPackage', async () => runCancelVisitPackageHttp(req, context)),
        '/api/dashboard/visit-packages/[id]/cancel',
    );
}
