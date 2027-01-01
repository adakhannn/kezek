import { MAP_LIBRARY_PATH } from '@shared-client/mapStyle';
import type * as MapLibreModule from 'maplibre-gl';

export type MapLibrary = typeof MapLibreModule;
export type MapCanvas = MapLibreModule.Map;
export type MapStyleSpecification = MapLibreModule.StyleSpecification;

const LOOK_ID = 'kelchi-map-look';

let library: Promise<MapLibrary> | null = null;
let attempt = 0;

/** The rules that put the marks over the map. Without them they would stand below it, so the map waits for them. */
function loadLook(again: string): Promise<void> {
    return new Promise((resolve, reject) => {
        document.getElementById(LOOK_ID)?.remove();
        const link = document.createElement('link');
        link.id = LOOK_ID;
        link.rel = 'stylesheet';
        link.href = `${MAP_LIBRARY_PATH}/maplibre-gl.css${again}`;
        link.onload = () => resolve();
        link.onerror = () => reject(new Error('the look of the map did not load'));
        document.head.appendChild(link);
    });
}

async function load(): Promise<MapLibrary> {
    // A browser remembers a module that did not arrive and refuses it until the page is left: another address is asked for anew.
    const again = attempt ? `?again=${attempt}` : '';
    const url = `${MAP_LIBRARY_PATH}/maplibre-gl.mjs${again}`;
    attempt += 1;
    const [module] = await Promise.all([
        import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url) as Promise<MapLibrary>,
        loadLook(again),
    ]);
    return module;
}

/**
 * The library that draws the map (docs/MAP.md): a file of our own website, asked for only where a map is looked at. It is not in the bundles of the pages:
 * the app loads the same file, and its second half runs apart from the page and has to have an address.
 */
export function loadMapLibrary(): Promise<MapLibrary> {
    library ??= load().catch((error: unknown) => {
        library = null;
        throw error;
    });
    return library;
}
