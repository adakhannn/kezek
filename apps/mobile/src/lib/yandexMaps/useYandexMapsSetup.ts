import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import Constants from 'expo-constants';

import { apiRequest } from '../api';
import { getMobileApiUrl } from '../apiUrl';
import { resolveYandexMapsApiKey } from './shared';

function buildKey(): string | null {
    // EXPO_PUBLIC_* is inlined at build time only when read literally.
    return resolveYandexMapsApiKey(process.env.EXPO_PUBLIC_YANDEX_MAPS_API_KEY, Constants.expoConfig?.extra?.yandexMapsApiKey);
}

/** The website's origin: the page runs "on" it, so the key's allowed-referrer rule matches. */
function pageBaseUrl(): string | undefined {
    try {
        return `${getMobileApiUrl()}/`;
    } catch {
        return undefined;
    }
}

export type YandexMapsSetup = {
    /** Null when neither the build nor the website has a key (or the website could not be asked). */
    apiKey: string | null;
    /** The key is being fetched from the website. */
    keyLoading: boolean;
    baseUrl: string | undefined;
};

/**
 * The key and origin of a Yandex map page. Without a key in the app build, the website's public
 * map key is used (GET /api/public/maps-config), so a map needs no extra build setting.
 */
export function useYandexMapsSetup(): YandexMapsSetup {
    const fromBuild = useMemo(buildKey, []);
    const remoteKey = useQuery({
        queryKey: ['maps-config'],
        queryFn: () => apiRequest<{ ok?: boolean; data?: { yandexMapsApiKey?: string | null } }>('/public/maps-config'),
        enabled: !fromBuild,
        staleTime: 60 * 60 * 1000,
    });
    const baseUrl = useMemo(pageBaseUrl, []);
    return {
        apiKey: fromBuild ?? resolveYandexMapsApiKey(remoteKey.data?.data?.yandexMapsApiKey ?? undefined, undefined),
        keyLoading: !fromBuild && remoteKey.isLoading,
        baseUrl,
    };
}
