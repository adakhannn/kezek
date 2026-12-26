export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runStaffRankingConsentHttp, runStaffRankingStateHttp } from '@/lib/rankings/rankingsHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** The signed-in master's ranking consent and places (cookie or mobile Bearer session). */
export async function GET(req: Request) {
    return withErrorHandler('StaffRankingConsent', async () => runStaffRankingStateHttp(req));
}

/** The master agrees to (or withdraws from) the Kelchi masters ranking: { optIn: boolean }. */
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('StaffRankingConsent', async () => runStaffRankingConsentHttp(req)),
        '/api/staff/ranking-consent',
    );
}
