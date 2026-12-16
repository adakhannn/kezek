import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runSectionsReadHttp, runSectionsWriteHttp } from '@/lib/sections/sectionsHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «Настройки → Разделы»: what the salon uses, owner only (docs/BUSINESS_SECTIONS.md). */
export async function GET(req: Request) {
    return withErrorHandler('BusinessSections', async () => runSectionsReadHttp(req));
}

export async function PUT(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessSectionsUpdate', async () => runSectionsWriteHttp(req)),
    '/api/dashboard/sections');
}
