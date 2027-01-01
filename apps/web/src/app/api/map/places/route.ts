export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runMapPlacesHttp } from '@/lib/mapPlacesHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** The address search of the map for who marks a branch (docs/MAP.md). */
export async function GET(req: Request) {
    return withRateLimit(req, RateLimitConfigs.read, () => withErrorHandler('MapPlaces', () => runMapPlacesHttp(req)), '/api/map/places');
}
