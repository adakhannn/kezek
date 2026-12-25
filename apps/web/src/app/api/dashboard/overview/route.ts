import { createErrorResponse, createSuccessResponse, withErrorHandler } from '@/lib/apiErrorHandler';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers } from '@/lib/authBiz';
import { loadDashboardHomeData } from '@/lib/dashboardHomeData';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The numbers of the business dashboard home (/dashboard) for the current business, as JSON. */
export async function GET(req: Request) {
    return withErrorHandler('DashboardOverview', async () => {
        const context = await getBizContextForManagers();
        const mismatch = businessMismatchResponse(req, context.bizId);
        if (mismatch) return mismatch;
        const data = await loadDashboardHomeData(context, getServiceClient());
        // A failed count is unknown, not zero (FE-08); the client shows its own load error.
        if (!data) return createErrorResponse('internal', undefined, undefined, 500);
        return createSuccessResponse(data);
    });
}
