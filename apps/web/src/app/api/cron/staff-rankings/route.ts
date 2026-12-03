export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runStaffRankingsCronHttp } from '@/lib/rankings/rankingsHttpService';

/**
 * GET /api/cron/staff-rankings
 * Nightly at 03:00 Asia/Bishkek: computes and freezes the last finished month and year once, then tells
 * masters of new top-10 places (docs/RATINGS_V2.md §3).
 */
export async function GET(req: Request) {
    return withErrorHandler('StaffRankingsCron', () => runStaffRankingsCronHttp(req));
}
