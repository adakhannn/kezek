import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { getRouteParam } from '@/lib/routeParams';
import { staffTimeOffRequestCancelHttp } from '@/lib/scheduling/timeOffRequests';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The master withdraws a pending request for days off (docs/api/BUSINESS_WORKFLOWS.md). */
export const POST = withLocalizedMessages(async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
    return withRateLimit(request, RateLimitConfigs.normal, () => withErrorHandler('StaffTimeOffRequestCancel', async () =>
        staffTimeOffRequestCancelHttp(request, (await getRouteParam(context, 'id')) ?? '')), '/api/staff/me/time-off-requests/[id]/cancel');
});
