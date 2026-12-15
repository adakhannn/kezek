import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';

export type PreferredLocale = 'ru' | 'ky' | 'en';

export function isPreferredLocale(value: unknown): value is PreferredLocale {
    return value === 'ru' || value === 'ky' || value === 'en';
}

/**
 * POST /api/profile/locale (FE-10): saves the site language of the signed-in user as
 * profiles.preferred_locale, the language of their booking notifications. Only the caller's session
 * names the profile: the mobile `Authorization: Bearer` token, else the web cookie session
 * (resolveRequestAuthContext). The body carries the language and nothing else is read from it. The
 * service client writes that one column of that one row; a user without a profile row changes nothing.
 *
 * `ifEmpty: true` (a language nobody picked: the browser's or the phone's) writes only while the
 * profile has no language. The answer is then the language the profile has now.
 */
export async function runProfileLocaleHttp(req: Request): Promise<NextResponse> {
    const authContext = await resolveRequestAuthContext(req, 'ProfileLocale');
    if (authContext instanceof Response) {
        return authContext as NextResponse;
    }
    const { user } = authContext;

    const body: unknown = await req.json().catch(() => null);
    const { locale, ifEmpty } = body && typeof body === 'object' && !Array.isArray(body)
        ? (body as { locale?: unknown; ifEmpty?: unknown })
        : {};
    if (!isPreferredLocale(locale)) {
        return createErrorResponse('validation', 'Неизвестный язык: допустимы ru, ky и en', undefined, 400);
    }

    const admin = createSupabaseAdminClient();
    const update = admin.from('profiles').update({ preferred_locale: locale }).eq('id', user.id);
    // The condition is part of the UPDATE, so a choice saved at the same moment is never overwritten.
    const { error } = await (ifEmpty === true ? update.is('preferred_locale', null) : update);
    if (error) {
        logError('ProfileLocale', 'Failed to save the preferred locale', error);
        return createErrorResponse('internal', undefined, undefined, 500);
    }

    if (ifEmpty === true) {
        const { data, error: readError } = await admin.from('profiles').select('preferred_locale').eq('id', user.id)
            .maybeSingle<{ preferred_locale: string | null }>();
        if (readError) {
            logError('ProfileLocale', 'Failed to read the preferred locale', readError);
            return createErrorResponse('internal', undefined, undefined, 500);
        }
        return createSuccessResponse({ locale: data?.preferred_locale ?? null });
    }

    return createSuccessResponse({ locale });
}
