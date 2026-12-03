import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getSupabaseAnonKey, getSupabaseUrl } from '@/lib/env';
import { resolveMobileBookingAuth } from '@/lib/mobileBookingAuthService';
import { listRebookCandidates, parseRebookLimit } from '@/lib/rebookCandidates';
import { createSupabaseAnonClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';

/** GET /api/mobile/rebook-candidates — the «Записаться снова» block (docs/REBOOK.md). */
export async function runRebookCandidatesHttp(req: Request): Promise<NextResponse> {
    // The app's Bearer token or the website cookie; a wrong Bearer never falls back to the cookie.
    const authResult = await resolveMobileBookingAuth({
        authorizationHeader: req.headers.get('Authorization'),
        supabaseUrl: getSupabaseUrl(),
        anonKey: getSupabaseAnonKey(),
        createServerClient: createSupabaseServerClient,
    });
    if (!authResult.ok) {
        return createErrorResponse(authResult.error, authResult.message, undefined, authResult.status);
    }

    const result = await listRebookCandidates({
        client: authResult.client,
        anon: createSupabaseAnonClient(),
        userId: authResult.user.id,
        limit: parseRebookLimit(new URL(req.url).searchParams.get('limit')),
    });
    if (!result.ok) {
        return createErrorResponse(result.error, result.message, undefined, result.status);
    }
    return createSuccessResponse({ candidates: result.candidates });
}
