export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runMobileHomeHttp } from '@/lib/mobileHomeHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** The home screen of the app: a page of places, the kinds of service and what the page may promise (docs/api/CLIENT_AND_AUTH_FLOWS.md). */
export async function GET(req: Request) {
    return withRateLimit(
        req,
        RateLimitConfigs.publicRead,
        () => withErrorHandler('MobileHome', async () => runMobileHomeHttp(req)),
        '/api/mobile/home',
    );
}
