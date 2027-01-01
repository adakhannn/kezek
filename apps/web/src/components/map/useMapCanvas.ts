'use client';

import { buildMapStyle, TOWN_VIEW } from '@shared-client/mapStyle';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { logWarn } from '@/lib/log';
import { loadMapLibrary, type MapCanvas, type MapLibrary, type MapStyleSpecification } from '@/lib/mapLibrary';

import './map.css';

export type MapView = { lat: number; lon: number; zoom: number };
export type ShownMap = { map: MapCanvas; library: MapLibrary };

/** A wide page shows the whole town from nearer. */
const townView = (width: number): MapView => (width < 640 ? TOWN_VIEW : { ...TOWN_VIEW, zoom: 12 });

/** A network that neither answers nor refuses: then the list and the address by hand are offered. A map that comes later is shown all the same. */
const WAIT_MS = 20_000;

/** Whether a media query holds now; false on the server and in a browser that cannot tell. */
export function useMedia(query: string): boolean {
    const subscribe = useCallback((changed: () => void) => {
        if (typeof window.matchMedia !== 'function') return () => {};
        const list = window.matchMedia(query);
        list.addEventListener('change', changed);
        return () => list.removeEventListener('change', changed);
    }, [query]);
    return useSyncExternalStore(subscribe, () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches, () => false);
}

/**
 * One map in a box of the page (docs/MAP.md), in the language and the colours of the page. `start` is where it opens, null = the whole town; later the
 * page moves it itself, and a map made anew opens where the one before it was left.
 * Nothing is loaded while the map is not `wanted`. The box must not be positioned itself: the library makes it `relative`.
 */
export function useMapCanvas({ start = null, wanted = true }: { start?: MapView | null; wanted?: boolean }) {
    const { t, locale } = useLanguage();
    const dark = useMedia('(prefers-color-scheme: dark)');
    const boxRef = useRef<HTMLDivElement>(null);
    const startRef = useRef(start);
    const [shown, setShown] = useState<ShownMap | null>(null);
    const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
    const [attempt, setAttempt] = useState(0);
    const title = t('common.map.mapView', 'Карта');

    useEffect(() => {
        if (!wanted) return;
        let map: MapCanvas | null = null;
        let left = false;
        let told = false;
        const failed = (error: unknown) => {
            if (left || told) return;
            told = true;
            clearTimeout(late);
            logWarn('Map', 'The map did not come', error);
            setState('failed');
        };
        const late = setTimeout(() => failed(new Error(`no map in ${WAIT_MS} ms`)), WAIT_MS);
        loadMapLibrary().then((library) => {
            if (left || !boxRef.current) return;
            const { lat, lon, zoom } = startRef.current ?? townView(boxRef.current.offsetWidth);
            const made = new library.Map({
                container: boxRef.current,
                center: [lon, lat],
                zoom,
                minZoom: 4,
                maxZoom: 19,
                attributionControl: { compact: false },
                // A plan of the town: north is always up.
                dragRotate: false,
                pitchWithRotate: false,
                touchPitch: false,
            });
            map = made;
            made.touchZoomRotate.disableRotation();
            made.keyboard.disableRotation();
            let arrived = false;
            let problem: unknown = null;
            // The town is shown from its first piece on: a slow network brings the others one by one.
            made.on('sourcedata', (event) => {
                if (!event.tile || arrived || left) return;
                arrived = true;
                clearTimeout(late);
                setState('ready');
            });
            made.on('error', (event) => { problem = event.error; });
            // A missing piece is a hole in the picture; not one piece is a map that did not come.
            made.once('load', () => {
                clearTimeout(late);
                if (!arrived) failed(problem);
            });
            setShown({ map: made, library });
        }).catch(failed);
        return () => {
            left = true;
            clearTimeout(late);
            if (map) {
                const { lat, lng } = map.getCenter();
                startRef.current = { lat, lon: lng, zoom: map.getZoom() };
                map.remove();
            }
            setShown(null);
            setState('loading');
        };
    }, [wanted, attempt]);

    useEffect(() => {
        if (!shown) return;
        shown.map.getCanvas().setAttribute('aria-label', title);
        shown.map.setStyle(buildMapStyle({ locale, dark }) as unknown as MapStyleSpecification);
    }, [shown, locale, dark, title]);

    const retry = useCallback(() => {
        setState('loading');
        setAttempt((number) => number + 1);
    }, []);

    return { boxRef, shown, state, retry };
}
