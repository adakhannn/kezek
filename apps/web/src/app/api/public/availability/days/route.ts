// apps/web/src/app/api/public/availability/days/route.ts — client direction C, package S (docs/api/BOOKING_AND_CATALOG.md)
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runPublicAvailabilityDaysHttp } from '@/lib/publicAvailabilityHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export async function GET(req: Request) {
    return withRateLimit(
        req,
        // Anonymous catalogue read: one CGNAT address carries many people.
        RateLimitConfigs.publicRead,
        () => withErrorHandler('PublicAvailabilityDays', async () => runPublicAvailabilityDaysHttp(req)),
        '/api/public/availability/days',
    );
}
