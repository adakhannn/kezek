import { fetchKeepingSession } from '@shared-client/busyAuth';
import {
    createSupabaseProxyFetch,
    forgetSupabaseRoute,
    resolveSupabaseProxyConfig,
    toDisplayStorageUrl,
    type SupabaseProxyConfig,
} from '@shared-client/supabaseProxy';
import Constants from 'expo-constants';

import { secureSessionStorage } from './secureSessionStorage';
import { createSupabaseFetch, SUPABASE_REQUEST_TIMEOUT_MS } from './supabaseFetch';

/**
 * App side of the optional Supabase proxy (R25-31, B1). `EXPO_PUBLIC_SUPABASE_PROXY_URL` (absolute, e.g.
 * `https://kelchi.kg/sb`) is inlined into the build by EAS. Set: direct first, the proxy only where the
 * direct address is blocked (audit A3). Unset: the proxy is off, requests and photo URLs go to Supabase exactly as before. Needs a new build; installed builds are not affected.
 */
export function appSupabaseUrl(): string | undefined {
    return process.env.EXPO_PUBLIC_SUPABASE_URL || Constants.expoConfig?.extra?.supabaseUrl;
}

export function appSupabaseProxyConfig(
    supabaseUrl: string | undefined = appSupabaseUrl(),
    proxyUrl: string | undefined = process.env.EXPO_PUBLIC_SUPABASE_PROXY_URL,
): SupabaseProxyConfig | null {
    // No relative form in the app: there is no current origin to resolve it against.
    return resolveSupabaseProxyConfig(supabaseUrl, proxyUrl, null);
}

/** Proxy-aware base fetch for the Supabase client, or null when the proxy is off. */
export function appSupabaseProxyFetch(config: SupabaseProxyConfig | null = appSupabaseProxyConfig()): typeof fetch | null {
    return config ? createSupabaseProxyFetch(config, (input, init) => fetch(input, init)) : null;
}

/** When the access token of the session that the app keeps ends (ms), under the key that supabase-js gives it; 0 without a session. */
async function accessEndsAt(): Promise<number> {
    const url = appSupabaseUrl();
    const kept = url ? await secureSessionStorage.getItem(`sb-${new URL(url).hostname.split('.')[0]}-auth-token`) : null;
    return kept ? ((JSON.parse(kept) as { expires_at?: number }).expires_at ?? 0) * 1000 : 0;
}

/**
 * The `fetch` of the app's Supabase client: every request ends within a bound (R25-30) and, with a proxy configured,
 * goes direct first (audit A3). A request that hit the bound is never repeated, a write may have reached the server;
 * it only makes the next request check the direct address again. A busy Supabase Auth signs nobody out (B-119).
 */
export function appSupabaseClientFetch(config: SupabaseProxyConfig | null, timeoutMs = SUPABASE_REQUEST_TIMEOUT_MS): typeof fetch {
    const proxyFetch = appSupabaseProxyFetch(config);
    return fetchKeepingSession(proxyFetch
        ? createSupabaseFetch(timeoutMs, proxyFetch, () => forgetSupabaseRoute(config))
        : createSupabaseFetch(timeoutMs), accessEndsAt);
}

let cachedConfig: SupabaseProxyConfig | null | undefined;

/** A stored photo URL for display: direct, and through the proxy only once the direct address was found blocked here. */
export function displayStorageUrl<T extends string | null | undefined>(url: T): T {
    if (!url) return url;
    if (cachedConfig === undefined) cachedConfig = appSupabaseProxyConfig();
    return toDisplayStorageUrl(url, cachedConfig);
}

/** Tests only. */
export function resetSupabaseProxyCacheForTests(): void {
    cachedConfig = undefined;
}
