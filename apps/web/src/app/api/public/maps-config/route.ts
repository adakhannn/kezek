import { MAP_LIBRARY_PATH, MAP_TILES_URL } from '@shared-client/mapStyle';
import { NextResponse } from 'next/server';

import { getYandexMapsApiKey } from '@/lib/env';

export const dynamic = 'force-dynamic';

/**
 * What the maps of the mobile app are made of (docs/MAP.md): where the data come from and which file of ours draws them. The app asks here, so that
 * an installed app gets a new source without an update. The Yandex key is only for apps built before 2 January 2027: it stands in the page of their
 * map and is limited by its allowed addresses, so it is no secret. Null when it is not set.
 */
export async function GET() {
    return NextResponse.json(
        { ok: true, data: { tilesUrl: MAP_TILES_URL, libraryPath: MAP_LIBRARY_PATH, yandexMapsApiKey: getYandexMapsApiKey() ?? null } },
        { headers: { 'Cache-Control': 'public, max-age=3600' } },
    );
}
