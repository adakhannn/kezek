import { isClientAudience } from '@shared-client/audience';
import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { invalidAudienceResponse } from '@/lib/audienceParam';
import { logError } from '@/lib/log';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';

/**
 * POST /api/profile/audience (docs/AUDIENCE_SPLIT.md): saves the catalog side the signed-in client picked
 * as profiles.audience: `women`, `men`, or `null` to show everything again. Only the caller's session
 * names the profile: the mobile `Authorization: Bearer` token, else the web cookie session. The body
 * carries the value and nothing else is read from it; the service client writes that one column of that
 * one row. /api/profile/update never touches the field.
 */
export async function runProfileAudienceHttp(req: Request): Promise<NextResponse> {
    const authContext = await resolveRequestAuthContext(req, 'ProfileAudience');
    if (authContext instanceof Response) {
        return authContext as NextResponse;
    }
    const { user } = authContext;

    const body: unknown = await req.json().catch(() => null);
    const hasField = !!body && typeof body === 'object' && !Array.isArray(body) && Object.hasOwn(body, 'audience');
    const audience = hasField ? (body as { audience?: unknown }).audience : undefined;
    if (!hasField || (audience !== null && !isClientAudience(audience))) {
        return invalidAudienceResponse();
    }

    const { error } = await createSupabaseAdminClient()
        .from('profiles')
        .update({ audience })
        .eq('id', user.id);
    if (error) {
        logError('ProfileAudience', 'Failed to save the audience choice', error);
        return createErrorResponse('internal', undefined, undefined, 500);
    }

    return createSuccessResponse({ audience });
}
