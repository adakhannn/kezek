import { MAX_PLACE_WORDS, MIN_PLACE_WORDS } from '@shared-client/mapPlaces';
import type { NextResponse } from 'next/server';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { alreadyReportedUnavailableResponse, createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { BizAccessError, getBizContextForManagers } from '@/lib/authBiz';
import { logWarn } from '@/lib/log';
import { findAddressAt, findPlaces } from '@/lib/mapPlaces';
import { requestLocale } from '@/lib/serverMessages';

/** Only for who marks a branch: the search is one for all of Kelchi, and a stranger must not use it up. Null = allowed. */
async function refuseOthers(): Promise<NextResponse | null> {
    try {
        await getBizContextForManagers();
        return null;
    } catch (error) {
        if (!(error instanceof BizAccessError) || error.code !== 'NO_BIZ_ACCESS') throw error;
        // The super administrator edits the branches of others without a business of their own.
        const admin = await requireCurrentSuperAdmin();
        return admin.ok ? null : admin.response;
    }
}

/** A point of Kyrgyzstan, with a margin; the search knows nothing beyond it. */
function readPoint(params: URLSearchParams): { lat: number; lon: number } | null {
    const lat = Number.parseFloat(params.get('lat') ?? '');
    const lon = Number.parseFloat(params.get('lon') ?? '');
    return lat > 38 && lat < 44 && lon > 68 && lon < 82 ? { lat, lon } : null;
}

/** With `q` the places for an address, near the point where the map looks; without it the address of the point. */
export async function runMapPlacesHttp(req: Request): Promise<NextResponse> {
    const refused = await refuseOthers();
    if (refused) return refused;

    const params = new URL(req.url).searchParams;
    const words = params.get('q')?.trim();
    const point = readPoint(params);
    if (words === undefined ? !point : words.length < MIN_PLACE_WORDS || words.length > MAX_PLACE_WORDS) {
        return createErrorResponse('validation', serverStaffRu['server.staff.mapWordsRequired'], undefined, 400);
    }
    const locale = await requestLocale();
    try {
        const places = words !== undefined ? await findPlaces(words, point, locale) : point ? await findAddressAt(point, locale) : [];
        return createSuccessResponse({ places });
    } catch (error) {
        logWarn('MapPlaces', 'The address search did not answer', error);
        return alreadyReportedUnavailableResponse(serverStaffRu['server.staff.mapSearchDown']);
    }
}
