import { isSpecialtySlug } from '@shared-client/rankings';
import { NextResponse } from 'next/server';


import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { invalidAudienceResponse, parseAudienceParam } from '@/lib/audienceParam';
import { listMobileBusinesses } from '@/lib/mobileBusinessesService';
import { INVALID_SPECIALTY_CODE, INVALID_SPECIALTY_MESSAGE } from '@/lib/specialtyParam';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';

export async function runMobileBusinessesHttp(req: Request): Promise<NextResponse> {
    const url = new URL(req.url);
    const audience = parseAudienceParam(url.searchParams.get('audience'));
    if (!audience.ok) return invalidAudienceResponse();
    const specialty = (url.searchParams.get('specialty') ?? '').trim();
    if (specialty && !isSpecialtySlug(specialty)) {
        return createErrorResponse(INVALID_SPECIALTY_CODE, INVALID_SPECIALTY_MESSAGE, undefined, 400);
    }
    const page = Number(url.searchParams.get('page') ?? '1');
    const limit = Number(url.searchParams.get('limit') ?? '20');
    const result = await listMobileBusinesses({
        supabase: createSupabaseAnonClient(),
        search: url.searchParams.get('search') ?? undefined,
        category: url.searchParams.get('category') ?? undefined,
        page: Number.isFinite(page) ? page : 1,
        limit: Number.isFinite(limit) ? limit : 20,
        audience: audience.audience,
        specialty: isSpecialtySlug(specialty) ? specialty : null,
    });

    if (!result.ok) {
        return createErrorResponse(result.error, result.message, result.details, result.status);
    }

    return createSuccessResponse(result.data);
}
