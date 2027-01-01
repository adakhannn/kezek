import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MAP_LIBRARY_PATH } from '@shared-client/mapStyle';

import { apiRequest } from '../api';
import { getMobileApiUrl } from '../apiUrl';
import { readMapSources, type MapSources } from './mapPage';

/** The website's origin: the page runs "on" it and loads the library of the map from there. */
function pageBaseUrl(): string | undefined {
    try {
        return `${getMobileApiUrl()}/`;
    } catch {
        return undefined;
    }
}

/** What a map page is built from. `sources` is null only while the website is being asked; one that does not answer changes nothing. */
export function useMapSetup(): { sources: MapSources | null; baseUrl: string | undefined } {
    const config = useQuery({
        queryKey: ['maps-config'],
        // The version of the library that this build is written for: should a later one need another page, the website still gives this build its own.
        queryFn: () => apiRequest<{ data?: unknown }>(`/public/maps-config?library=${MAP_LIBRARY_PATH.split('/').pop()}`),
        staleTime: 60 * 60 * 1000,
        retry: false,
    });
    const sources = useMemo(() => (config.isLoading ? null : readMapSources(config.data?.data)), [config.isLoading, config.data]);
    const baseUrl = useMemo(pageBaseUrl, []);
    return { sources, baseUrl };
}
