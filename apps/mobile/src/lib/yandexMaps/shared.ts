/*
 * What every Yandex map page of the app shares (the branch picker in the business cabinet and the
 * client map of salons): coordinates, the API key and language, the inert page config and the
 * page shell with the darkened tiles. Pure functions only, so they are unit-tested.
 */

/** Osh centre (Kezek serves Osh first): the start of a map with nothing better to show. */
export const DEFAULT_MAP_CENTER = { lat: 40.5283, lon: 72.7985 } as const;

/** The terms of Yandex Maps: their licence asks a mobile app for this link next to its own documents. */
export const YANDEX_MAPS_TERMS_URL = 'https://yandex.ru/legal/maps_termsofuse';

/**
 * The strip along the bottom edge of a map with «В Карты», «Условия» and the logo of Yandex. Their licence
 * forbids hiding or covering it and lets them block the key without a word (docs/OPERATIONS.md, «Нормы
 * внешних сервисов»), so nothing of ours is drawn over it.
 */
export const YANDEX_MARKS_HEIGHT = 32;

export type LatLon = { lat: number; lon: number };

export type MapLoadErrorReason = 'script' | 'timeout' | 'init';

export const MAP_LOAD_ERROR_REASONS: readonly MapLoadErrorReason[] = ['script', 'timeout', 'init'];

export function isValidLatLon(lat: unknown, lon: unknown): boolean {
    return (
        typeof lat === 'number' && typeof lon === 'number' &&
        Number.isFinite(lat) && Number.isFinite(lon) &&
        Math.abs(lat) <= 90 && Math.abs(lon) <= 180
    );
}

/** The Yandex Maps JS API language: Kyrgyz is not offered, the Russian map is the closest. */
export function yandexMapsLang(locale: string): 'ru_RU' | 'en_US' {
    return locale === 'en' ? 'en_US' : 'ru_RU';
}

/**
 * The Yandex Maps JS API key: the website's NEXT_PUBLIC_YANDEX_MAPS_API_KEY, given to the app build
 * as EXPO_PUBLIC_YANDEX_MAPS_API_KEY (or expo.extra.yandexMapsApiKey). Null when not configured.
 */
export function resolveYandexMapsApiKey(fromEnv: string | undefined, fromExtra: unknown): string | null {
    const value = (fromEnv && fromEnv.trim()) || (typeof fromExtra === 'string' ? fromExtra.trim() : '');
    return value || null;
}

/** JSON safe to place inside an inline <script>: no "</script>", no HTML comment openers. */
export function scriptSafeJson(value: unknown): string {
    return JSON.stringify(value)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .split(String.fromCharCode(0x2028)).join('\\u2028')
        .split(String.fromCharCode(0x2029)).join('\\u2029');
}

/**
 * The app's map pin (fill, ring) as an image URL for a Yandex placemark (44x56). The centre is a
 * ring-coloured disc; `dot` adds a core in that colour (the client map's violet «free today» dot,
 * direction C §5.8 — on the dark disc, so it keeps its contrast on a light pin).
 */
export function markerSvgDataUrl(fill: string, ring: string, dot?: string): string {
    const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="44" height="56" viewBox="0 0 44 56">' +
        `<path d="M22 54s18-17.4 18-31A18 18 0 0 0 4 23c0 13.6 18 31 18 31z" fill="${fill}" stroke="${ring}" stroke-width="3"/>` +
        `<circle cx="22" cy="23" r="${dot ? 9 : 7}" fill="${ring}"/>` +
        (dot ? `<circle cx="22" cy="23" r="5.5" fill="${dot}"/>` : '') +
        '</svg>';
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * The page shell: a full-bleed #map, the config as an inert global, then the page script.
 * Yandex has no dark scheme in API 2.1: in the dark theme the tile layer is inverted and re-hued,
 * markers are not.
 */
export function buildYandexMapPage({ configGlobal, config, background, dark, script }: {
    configGlobal: string;
    config: unknown;
    background: string;
    dark: boolean;
    script: string;
}): string {
    const darkCss = dark
        ? '[class*="ground-pane"]{filter:invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.88) saturate(0.55);}'
        : '';
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<style>
html,body,#map{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:${background};}
body{-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;}
${darkCss}
</style>
</head>
<body>
<div id="map"></div>
<script>window.${configGlobal} = ${scriptSafeJson(config)};</script>
<script>${script}</script>
</body>
</html>`;
}

/**
 * The exact origin of an http(s) address, or null. An address with a user name or password is
 * refused: `https://kezek.vercel.app@evil.com` names evil.com as its host.
 */
export function exactHttpOrigin(url: string | undefined): string | null {
    if (!url) return null;
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
        if (parsed.username || parsed.password) return null;
        return parsed.origin && parsed.origin !== 'null' ? parsed.origin : null;
    } catch {
        return null;
    }
}

/**
 * The web page behind a link of the map. On Android «В Карты» is an `intent:` link: it names the app of
 * Yandex Maps and the page to open without it. The page is enough: Android hands it to that app when it is
 * installed. Null for a link that leads to no web page.
 */
function webPageOf(url: string): string | null {
    if (/^https?:/i.test(url)) return url;
    const fallback = /^intent:/i.test(url) ? /;S\.browser_fallback_url=([^;]+)/.exec(url)?.[1] : undefined;
    if (!fallback) return null;
    try {
        const page = decodeURIComponent(fallback);
        return exactHttpOrigin(page) ? page : null;
    } catch {
        return null;
    }
}

/**
 * WebView navigation of a map page: the page itself and the API's frames load; a tapped link
 * («В Карты», the terms, the logo) leaves the app, and a link the phone cannot open does nothing:
 * loaded here, it would put an error in place of the map. Returns whether the WebView may load the request.
 * The page's own address is matched by its exact origin (audit M16): a prefix match let
 * `kezek.vercel.app.evil.com` through.
 */
export function mapPageMayLoad(
    request: { url: string; isTopFrame?: boolean },
    baseUrl: string | undefined,
    openExternal: (url: string) => void,
): boolean {
    if (request.isTopFrame === false || /^(about|data|blob):/i.test(request.url)) return true;
    const allowedOrigin = exactHttpOrigin(baseUrl);
    if (allowedOrigin && exactHttpOrigin(request.url) === allowedOrigin) return true;
    const page = webPageOf(request.url);
    if (page) openExternal(page);
    return false;
}
