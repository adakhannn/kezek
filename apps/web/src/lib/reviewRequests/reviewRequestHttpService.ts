import type { NextResponse } from 'next/server';

import {
    optOutReviewRequests,
    readReviewRequest,
    reviewRequestSubmitSchema,
    reviewRequestTokenSchema,
    submitReviewRequest,
} from './reviewRequestService';

import { createSuccessResponse } from '@/lib/apiErrorHandler';
import { getServiceClient } from '@/lib/supabaseService';
import { validateRequest } from '@/lib/validation/apiValidation';

/**
 * Review links (docs/REVIEW_REQUESTS.md): no session is needed, the token is the proof. The token travels
 * in the JSON body, never in a query string, so access logs and API metrics do not hold working links.
 * The service client is used only through the token-bound definer functions of 20261212090100.
 */
export async function runReviewRequestViewHttp(req: Request): Promise<NextResponse> {
    const validation = await validateRequest(req, reviewRequestTokenSchema);
    if (!validation.success) return validation.response;
    return createSuccessResponse(await readReviewRequest(getServiceClient(), validation.data.token));
}

export async function runReviewRequestSubmitHttp(req: Request): Promise<NextResponse> {
    const validation = await validateRequest(req, reviewRequestSubmitSchema);
    if (!validation.success) return validation.response;
    const state = await submitReviewRequest(getServiceClient(), validation.data);
    return createSuccessResponse({ state });
}

export async function runReviewRequestOptOutHttp(req: Request): Promise<NextResponse> {
    const validation = await validateRequest(req, reviewRequestTokenSchema);
    if (!validation.success) return validation.response;
    const state = await optOutReviewRequests(getServiceClient(), validation.data.token);
    return createSuccessResponse({ state });
}
