import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { getRouteParam } from '@/lib/routeParams';
import { managerTimeOffRequestDecideHttp } from '@/lib/scheduling/timeOffRequests';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The owner approves (the days become «Не работает») or declines a request for days off (docs/api/BUSINESS_WORKFLOWS.md). */
export const POST = withLocalizedMessages(async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
    return withRateLimit(request, RateLimitConfigs.normal, () => withErrorHandler('TimeOffRequestDecide', async () =>
        managerTimeOffRequestDecideHttp(request, (await getRouteParam(context, 'id')) ?? '')), '/api/dashboard/schedule/time-off-requests/[id]');
});
