import { isAudienceChoice } from '@shared-client/audience';
import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { invalidAudienceResponse } from '@/lib/audienceParam';
import { logError } from '@/lib/log';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';

/**
 * POST /api/profile/audience (docs/AUDIENCE_SPLIT.md): saves what the signed-in client answered to «Кому» as
 * profiles.audience: `women`, `men` or `all`. The app builds before 29 December 2026 send `null` for «Всем»:
 * it is saved as `all` too, for an empty profile means that nothing was chosen. Only the caller's session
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
    const audience = hasField ? (body as { audience?: unknown }).audience ?? 'all' : undefined;
    if (!isAudienceChoice(audience)) {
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
