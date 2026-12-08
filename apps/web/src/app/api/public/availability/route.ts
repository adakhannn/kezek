// apps/web/src/app/api/public/availability/route.ts — client direction C, package S (docs/api/BOOKING_AND_CATALOG.md)
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runPublicAvailabilityHttp } from '@/lib/publicAvailabilityHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export async function GET(req: Request) {
    return withRateLimit(
        req,
        // Anonymous catalogue read: one CGNAT address carries many people.
        RateLimitConfigs.publicRead,
        () => withErrorHandler('PublicAvailability', async () => runPublicAvailabilityHttp(req)),
        '/api/public/availability',
    );
}
