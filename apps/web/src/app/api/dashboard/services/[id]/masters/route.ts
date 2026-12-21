import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, routeRateLimit, withRateLimit } from '@/lib/rateLimit';
import { runServiceMasterHttp } from '@/lib/serviceMasterHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Whether a master performs a service: one write path for the site and the app (audit M19). */
export async function PUT(req: Request, context: unknown) {
    return withRateLimit(
        req,
        routeRateLimit('api/dashboard/services/[id]/masters', RateLimitConfigs.normal),
        () => withErrorHandler('ServiceMaster', async () => runServiceMasterHttp(req, context)),
        '/api/dashboard/services/[id]/masters',
    );
}
