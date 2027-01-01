import { colors } from '../../../../constants/colors';
import type { Locale } from '../../../../i18n/locale';
import { buildMapPage, type LatLon, type MapSources, type MapView } from '../../../../lib/maps/mapPage';
import { MAP_PICKER_SOURCE } from './mapPickerBridge';

/** The mark of the entrance: the client map's pin with the violet core. */
const MARK =
    '<svg xmlns="http://www.w3.org/2000/svg" width="44" height="56" viewBox="0 0 44 56" style="display:block">' +
    `<path d="M22 54s18-17.4 18-31A18 18 0 0 0 4 23c0 13.6 18 31 18 31z" fill="${colors.accent.fill}" stroke="${colors.surface.canvas}" stroke-width="3"/>` +
    `<circle cx="22" cy="23" r="9" fill="${colors.surface.canvas}"/><circle cx="22" cy="23" r="5.5" fill="${colors.availability.free}"/></svg>`;

const PAGE_PART = `function (map, library, C, post) {
    var mark = null, carried = false;
    function tell(type, at) { post({ type: type, lat: at.lat, lon: at.lng }); }

    function put(lat, lon) {
        if (!mark) {
            var pin = document.createElement('div');
            pin.innerHTML = C.markPicture;
            pin.setAttribute('role', 'img');
            pin.setAttribute('aria-label', C.markLabel);
            mark = new library.Marker({ element: pin, anchor: 'bottom', draggable: true, offset: [0, 2] });
            mark.setLngLat([lon, lat]).addTo(map);
            mark.on('dragstart', function () { carried = true; });
            mark.on('dragend', function () { carried = false; tell('pick', mark.getLngLat()); });
        } else {
            mark.setLngLat([lon, lat]);
        }
    }

    map.on('click', function (event) {
        // A press on the mark itself is the beginning of a move that did not happen.
        if (mark && mark.getElement().contains(event.originalEvent.target)) return;
        put(event.lngLat.lat, event.lngLat.lng);
        tell('pick', event.lngLat);
    });
    function look() { tell('look', map.getCenter()); }
    map.on('moveend', look);
    // The first search may begin before anybody has moved the map.
    look();
    if (C.mark) put(C.mark.lat, C.mark.lon);

    return function (command) {
        // A late answer does not take the mark out of the hand.
        if (carried) return;
        if (command.type === 'mark') put(command.lat, command.lon);
        if (command.zoom) map.flyTo({ center: [command.lon, command.lat], zoom: command.zoom, duration: 700 });
    };
}`;

/** The page of the picker: the map and the mark of the entrance. The address, the search and the buttons are native, above it. */
export function buildMapPickerHtml({ locale, title, markLabel, sources, baseUrl, start, mark, timeoutMs }: {
    locale: Locale;
    title: string;
    markLabel: string;
    sources: MapSources;
    baseUrl: string | undefined;
    start: MapView;
    /** The entrance marked before. */
    mark: LatLon | null;
    timeoutMs?: number;
}): string {
    return buildMapPage({
        tag: MAP_PICKER_SOURCE,
        part: PAGE_PART,
        config: { mark, markLabel, markPicture: MARK },
        locale,
        title,
        sources,
        baseUrl,
        start,
        timeoutMs,
    });
}
