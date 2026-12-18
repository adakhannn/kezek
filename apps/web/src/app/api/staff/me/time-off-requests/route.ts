import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { staffTimeOffRequestCreateHttp, staffTimeOffRequestsListHttp } from '@/lib/scheduling/timeOffRequests';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** «Попросить выходной»: the master's own requests (docs/api/BUSINESS_WORKFLOWS.md). */
export const GET = withLocalizedMessages(async function GET(request: Request) {
    return withErrorHandler('StaffTimeOffRequests', () => staffTimeOffRequestsListHttp(request));
});

/** «Попросить выходной»: the master asks for days off; the owner is told. */
export const POST = withLocalizedMessages(async function POST(request: Request) {
    return withRateLimit(request, RateLimitConfigs.normal,
        () => withErrorHandler('StaffTimeOffRequestCreate', () => staffTimeOffRequestCreateHttp(request)), '/api/staff/me/time-off-requests');
});
