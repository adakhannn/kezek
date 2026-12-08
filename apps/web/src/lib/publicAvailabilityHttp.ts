import type { NextResponse } from 'next/server';

import {
    createErrorResponse,
    createSuccessResponse,
    featureDisabledResponse,
    reportDatabaseError,
    type ApiErrorResponse,
} from '@/lib/apiErrorHandler';
import { INVALID_AUDIENCE_CODE, INVALID_AUDIENCE_MESSAGE, parseAudienceParam } from '@/lib/audienceParam';
import {
    AVAILABILITY_CACHE_CONTROL,
    AVAILABILITY_DAYS_CACHE_CONTROL,
    loadPublicAvailability,
    loadPublicAvailabilityDays,
    parseAvailabilityDaysQuery,
    parseAvailabilityQuery,
    type AvailabilityFailure,
} from '@/lib/publicAvailability';
import { listPublicSpecialties, PUBLIC_SPECIALTIES_CACHE_CONTROL } from '@/lib/publicSpecialties';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbQueryClient } from '@/lib/supabaseTypes';

/**
 * HTTP side of the public free-time endpoints (client direction C, package S). The `Authorization`
 * header is ignored on purpose: the answer is computed as an anonymous visitor and cached by the CDN.
 */

function failureResponse(failure: AvailabilityFailure): NextResponse<ApiErrorResponse> {
    if (failure.status === 503) {
        // Before the SQL function is deployed this is the expected answer; it is not a server error.
        return failure.reported
            ? createErrorResponse('service_unavailable', failure.message, undefined, 503)
            : featureDisabledResponse(failure.message);
    }
    if (failure.status === 500) {
        return createErrorResponse('internal', reportDatabaseError('PublicAvailability', failure.cause, failure.message), undefined, 500);
    }
    return createErrorResponse(failure.error, failure.message, undefined, failure.status);
}

function cached<T extends NextResponse>(response: T, cacheControl: string): T {
    response.headers.set('Cache-Control', cacheControl);
    return response;
}

export async function runPublicAvailabilityHttp(
    req: Request,
    { db = getServiceClient() as DbQueryClient, now = new Date() }: { db?: DbQueryClient; now?: Date } = {},
): Promise<NextResponse> {
    const parsed = parseAvailabilityQuery(new URL(req.url).searchParams, now);
    if (!parsed.ok) return failureResponse(parsed);
    const result = await loadPublicAvailability({ db, query: parsed.query, now });
    if (!result.ok) return failureResponse(result);
    return cached(createSuccessResponse(result.data), AVAILABILITY_CACHE_CONTROL);
}

export async function runPublicAvailabilityDaysHttp(
    req: Request,
    { db = getServiceClient() as DbQueryClient, now = new Date() }: { db?: DbQueryClient; now?: Date } = {},
): Promise<NextResponse> {
    const parsed = parseAvailabilityDaysQuery(new URL(req.url).searchParams, now);
    if (!parsed.ok) return failureResponse(parsed);
    const result = await loadPublicAvailabilityDays({ db, query: parsed.query, now });
    if (!result.ok) return failureResponse(result);
    return cached(createSuccessResponse(result.data), AVAILABILITY_DAYS_CACHE_CONTROL);
}

export async function runPublicSpecialtiesHttp(
    req: Request,
    { db = createSupabaseAnonClient() as DbQueryClient }: { db?: DbQueryClient } = {},
): Promise<NextResponse> {
    const audience = parseAudienceParam(new URL(req.url).searchParams.get('audience'));
    if (!audience.ok) return createErrorResponse(INVALID_AUDIENCE_CODE, INVALID_AUDIENCE_MESSAGE, undefined, 400);
    const result = await listPublicSpecialties({ supabase: db, audience: audience.audience });
    if (!result.ok) {
        return createErrorResponse('internal', reportDatabaseError('PublicSpecialties', result.error, result.message), undefined, 500);
    }
    return cached(createSuccessResponse(result.data), PUBLIC_SPECIALTIES_CACHE_CONTROL);
}
