/*
 * What the two map pages of the app share (the client map of salons and the place of a branch in the business cabinet): the page of the WebView, the library
 * that draws it and the way of its links. It is the map of the website (docs/MAP.md): the same data, the same file of the library, the same look by night.
 * Pure functions only, so they are unit-tested.
 */
import { buildMapStyle, MAP_LIBRARY_PATH, MAP_TILES_URL } from '@shared-client/mapStyle';

import { colors } from '../../constants/colors';
import type { Locale } from '../../i18n/locale';

export type LatLon = { lat: number; lon: number };
export type MapView = LatLon & { zoom: number };

/** The line at the bottom edge that names who the map is from: their licences ask for it, so nothing of ours is drawn over it. */
export const MAP_CREDITS_HEIGHT = 32;

/** `script`: the library did not come, `data`: not one piece of the town came, `init`: this phone cannot draw the map. */
export type MapLoadErrorReason = 'script' | 'timeout' | 'init' | 'data';

const MAP_LOAD_ERROR_REASONS: readonly unknown[] = ['script', 'timeout', 'init', 'data'];

export function isValidLatLon(lat: unknown, lon: unknown): boolean {
    return (
        typeof lat === 'number' && typeof lon === 'number' &&
        Number.isFinite(lat) && Number.isFinite(lon) &&
        Math.abs(lat) <= 90 && Math.abs(lon) <= 180
    );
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
 * The exact origin of an http(s) address, or null. An address with a user name or password is
 * refused: `https://kelchi.kg@evil.com` names evil.com as its host.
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

/** Where the data of the map and its library come from. */
export type MapSources = { tilesUrl: string; libraryPath: string };

/** What the website answers (GET /api/public/maps-config): new data or a newer library reach an installed app without a build. Without an answer, what the app was built with. */
export function readMapSources(answer: unknown): MapSources {
    const { tilesUrl, libraryPath } = (answer ?? {}) as { tilesUrl?: unknown; libraryPath?: unknown };
    return {
        tilesUrl: typeof tilesUrl === 'string' && exactHttpOrigin(tilesUrl)?.startsWith('https:') ? tilesUrl : MAP_TILES_URL,
        libraryPath: typeof libraryPath === 'string' && /^\/vendor\/maplibre-gl\/[\d.]+$/.test(libraryPath) ? libraryPath : MAP_LIBRARY_PATH,
    };
}

/* ===================== the page ===================== */

/**
 * What both pages do: load the library from the website, make the map, tell the app that it is there or why it is not, and hand the commands of the app to
 * the part of the page (`window.__kezekMapPart`). Old syntax on purpose: a WebView too old for the library must still be able to say so.
 */
const PAGE_SCRIPT = `
(function () {
    var C = window.__KEZEK_MAP_CONFIG__;
    var part = null;
    var over = false;

    function post(message) {
        message.source = C.tag;
        if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(message));
    }
    function finish(message) {
        if (over) return;
        over = true;
        clearTimeout(timer);
        post(message);
    }
    function fail(reason) { finish({ type: 'error', reason: reason }); }
    var timer = setTimeout(function () { fail('timeout'); }, C.timeoutMs);

    window.__kezekMap = {
        run: function (json) {
            var command;
            try { command = JSON.parse(json); } catch (e) { return; }
            if (part) part(command);
        }
    };

    function look() {
        return new Promise(function (resolve, reject) {
            var link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = C.library + '/maplibre-gl.css';
            link.onload = resolve;
            link.onerror = reject;
            document.head.appendChild(link);
        });
    }

    function start(library) {
        var map = new library.Map({
            container: 'map',
            style: C.style,
            center: [C.start.lon, C.start.lat],
            zoom: C.start.zoom,
            minZoom: 4,
            maxZoom: 19,
            attributionControl: { compact: false },
            dragRotate: false,
            pitchWithRotate: false,
            touchPitch: false,
            locale: { 'Map.Title': C.title }
        });
        map.touchZoomRotate.disableRotation();
        map.once('style.load', function () { part = window.__kezekMapPart(map, library, C, post); });
        // Shown from the first piece of the town on; a slow network brings the others one by one.
        map.on('sourcedata', function (event) {
            if (event.tile && event.sourceId === 'map' && part) finish({ type: 'ready' });
        });
        map.once('load', function () { fail('data'); });
    }

    if (!window.__kezekMapImport) return fail('script');
    Promise.all([window.__kezekMapImport(C.library + '/maplibre-gl.mjs'), look()]).then(function (loaded) {
        try { start(loaded[0]); } catch (e) { fail('init'); }
    }, function () { fail('script'); });
})();
`;

/**
 * A page with nothing but the map. `part` is the source of `function (map, library, C, post)`: it adds what this page shows and returns the function that
 * takes the commands of the app; `config` is what it finds in `C`.
 */
export function buildMapPage({ tag, part, config = {}, locale, title, sources, baseUrl, start, timeoutMs = 20_000 }: {
    /** Every event the page posts carries this tag. */
    tag: string;
    part: string;
    config?: Record<string, unknown>;
    locale: Locale;
    /** What a screen reader calls the map. */
    title: string;
    sources: MapSources;
    /** The address the page runs under: the library comes from there. */
    baseUrl: string | undefined;
    start: MapView;
    /** After this a map that never came is reported. */
    timeoutMs?: number;
}): string {
    const whole = {
        ...config,
        tag,
        title,
        start,
        timeoutMs,
        library: `${exactHttpOrigin(baseUrl) ?? ''}${sources.libraryPath}`,
        style: buildMapStyle({ locale, dark: true, tilesUrl: sources.tilesUrl }),
    };
    return `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<style>
html,body,#map{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:${colors.surface.canvas};}
body{-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;}
#map .maplibregl-canvas-container{isolation:isolate;}
#map .maplibregl-ctrl-attrib{margin:0;padding:0 6px;border-top-left-radius:6px;background:${colors.surface.card}d1;color:${colors.text.secondary};font:10.5px/18px sans-serif;}
#map .maplibregl-ctrl-attrib a{color:inherit;}
</style>
</head>
<body>
<div id="map"></div>
<script>window.__KEZEK_MAP_CONFIG__ = ${scriptSafeJson(whole)};</script>
<script>window.__kezekMapImport = function (url) { return import(url); };</script>
<script>window.__kezekMapPart = ${part};</script>
<script>${PAGE_SCRIPT}</script>
</body>
</html>`;
}

/* ===================== between the page and the app ===================== */

/** A posted message as an object; null for anything that the page with this tag did not produce. */
export function readPageMessage(data: string, tag: string): Record<string, unknown> | null {
    let raw: unknown;
    try {
        raw = JSON.parse(data);
    } catch {
        return null;
    }
    if (!raw || typeof raw !== 'object' || (raw as { source?: unknown }).source !== tag) return null;
    return raw as Record<string, unknown>;
}

export function readMapErrorReason(reason: unknown): MapLoadErrorReason {
    return MAP_LOAD_ERROR_REASONS.includes(reason) ? reason as MapLoadErrorReason : 'init';
}

/**
 * The script for WebView.injectJavaScript: the command travels as a JSON string literal and the
 * page parses it, so no value is ever evaluated as code.
 */
export function mapCommandScript(command: object): string {
    return `window.__kezekMap && window.__kezekMap.run(${JSON.stringify(JSON.stringify(command))}); true;`;
}

/**
 * WebView navigation of a map page: the page itself loads; a tapped link (who the map is from) leaves the app. Returns whether the WebView may load the
 * request. The page's own address is matched by its exact origin (audit M16): a prefix match let `kelchi.kg.evil.com` through.
 */
export function mapPageMayLoad(
    request: { url: string; isTopFrame?: boolean },
    baseUrl: string | undefined,
    openExternal: (url: string) => void,
): boolean {
    if (request.isTopFrame === false || /^(about|data|blob):/i.test(request.url)) return true;
    const allowedOrigin = exactHttpOrigin(baseUrl);
    if (allowedOrigin && exactHttpOrigin(request.url) === allowedOrigin) return true;
    if (/^https?:/i.test(request.url)) openExternal(request.url);
    return false;
}
