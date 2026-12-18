import { teamWeekHttp } from '@/lib/scheduling/teamWeek';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** «График» of the team: one week, every active master (docs/api/STAFF_AND_FINANCE.md). */
export const GET = withLocalizedMessages(async function GET(request: Request) {
    return teamWeekHttp(request);
});
