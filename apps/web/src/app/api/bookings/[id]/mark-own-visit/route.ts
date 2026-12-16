import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runMarkOwnVisitHttp } from '@/lib/markAttendanceHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «Пришёл» by the visit's own master while the owner keeps «Финансы» off (docs/BUSINESS_SECTIONS.md). */
export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, async () =>
        withErrorHandler('BookingsMarkOwnVisit', () => runMarkOwnVisitHttp(req, context)),
        '/api/bookings/[id]/mark-own-visit',
    );
}
