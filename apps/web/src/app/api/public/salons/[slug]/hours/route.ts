import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runPublicSalonHoursHttp } from '@/lib/publicAvailabilityHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The working hours by weekday and the closed dates of a salon's branches (docs/api/BOOKING_AND_CATALOG.md); the website's page has them already. */
export async function GET(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.publicRead, () =>
        withErrorHandler('PublicSalonHours', async () => runPublicSalonHoursHttp(context)),
    '/api/public/salons/[slug]/hours');
}
