import { NextResponse } from 'next/server';


import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { CLOSE_SHIFTS_REQUEST_TIMEOUT_MS, runCloseShiftsCron } from '@/lib/closeShiftsCronService';
import { isAuthorizedCronRequest } from '@/lib/cronAuthorization';
import { trackCronExecution } from '@/lib/cronExecutionTracking';
import { getServiceClient } from '@/lib/supabaseService';

export async function runCloseShiftsCronHttp(
    req: Request,
    cronSecret: string | undefined,
): Promise<NextResponse> {
    if (!isAuthorizedCronRequest(req, cronSecret)) {
        return createErrorResponse('auth', 'Не авторизован', undefined, 401);
    }

    return trackCronExecution('close-shifts', async () => {

    // Every request has a transport deadline; a timed-out call comes back as an error, the run answers
    // ok:false and trackCronExecution records the tick as failed instead of leaving it running.
    const result = await runCloseShiftsCron({ supabase: getServiceClient({ timeoutMs: CLOSE_SHIFTS_REQUEST_TIMEOUT_MS }) });

    if (!result.ok) {
        return createErrorResponse(result.error, result.message, result.details, result.status);
    }

    return createSuccessResponse(result.data);
    });
}
