import type { NextResponse } from 'next/server';

import { HOME_SEARCH_MAX, parseHomeKind } from '@/app/_components/home/homeModel';
import { createSuccessResponse } from '@/lib/apiErrorHandler';
import { invalidAudienceResponse, parseAudienceParam } from '@/lib/audienceParam';
import { loadMobileHome } from '@/lib/homeCatalog';

/** The answer is the same for everybody, so the CDN keeps it as long as it keeps the free times. */
const CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=120';
const PAGE_MAX = 100;

export async function runMobileHomeHttp(req: Request): Promise<NextResponse> {
    const params = new URL(req.url).searchParams;
    const audience = parseAudienceParam(params.get('audience'));
    if (!audience.ok) return invalidAudienceResponse();
    // A list that could not be read throws: withErrorHandler answers 500 without the details of the database.
    const home = await loadMobileHome({
        audience: audience.audience,
        q: (params.get('q') ?? '').trim().slice(0, HOME_SEARCH_MAX),
        cat: parseHomeKind(params.get('cat')),
        page: Math.min(PAGE_MAX, Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1)),
    });
    const response = createSuccessResponse(home);
    response.headers.set('Cache-Control', CACHE_CONTROL);
    return response;
}
