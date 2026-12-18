import { withErrorHandler } from '@/lib/apiErrorHandler';
import { managerTimeOffRequestsListHttp } from '@/lib/scheduling/timeOffRequests';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** «Просьбы о выходном» in the team «График»: the pending requests of the business (docs/api/BUSINESS_WORKFLOWS.md). */
export const GET = withLocalizedMessages(async function GET(request: Request) {
    return withErrorHandler('TimeOffRequests', () => managerTimeOffRequestsListHttp(request));
});
