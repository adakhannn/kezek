import { colors } from '../../constants/colors';
import type { Locale } from '../../i18n/locale';
import { buildMapPage, type MapSources } from '../../lib/maps/mapPage';
import { TOWN_VIEW } from '@shared-client/mapStyle';
import { BRANCH_MAP_SOURCE } from './branchMapBridge';

/** Nearer than this every salon has a pin of its own; from further off neighbours share a disc with their number. */
const OWN_PIN_ZOOM = 15;

/*
 * The salons on the map: pins and discs are drawn by the map itself, so a hundred of them move as smoothly as three. The chosen one lies in a source of its
 * own: larger, above the others and never hidden in a disc.
 */
const PAGE_PART = `function (map, library, C, post) {
    var salons = [];
    var chosen = null;

    function picture(scale, free) {
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(44 * scale);
        canvas.height = Math.round(56 * scale);
        var pen = canvas.getContext('2d');
        function disc(radius, color) {
            pen.beginPath();
            pen.arc(22, 23, radius, 0, Math.PI * 2);
            pen.fillStyle = color;
            pen.fill();
        }
        pen.scale(scale, scale);
        var shape = new Path2D('M22 54s18-17.4 18-31A18 18 0 0 0 4 23c0 13.6 18 31 18 31z');
        pen.fillStyle = C.pin;
        pen.fill(shape);
        pen.strokeStyle = C.ring;
        pen.lineWidth = 3;
        pen.stroke(shape);
        disc(free ? 9 : 7, C.ring);
        if (free) disc(5.5, C.free);
        return pen.getImageData(0, 0, canvas.width, canvas.height);
    }
    [['pin', 3], ['pin-chosen', 3.55]].forEach(function (size) {
        map.addImage(size[0], picture(size[1], false), { pixelRatio: 3 });
        map.addImage(size[0] + '-free', picture(size[1], true), { pixelRatio: 3 });
    });

    function collection(places) {
        return {
            type: 'FeatureCollection',
            features: places.map(function (place) {
                return {
                    type: 'Feature',
                    geometry: { type: 'Point', coordinates: [place.lon, place.lat] },
                    properties: { id: place.id || '', free: !!place.free }
                };
            })
        };
    }
    function pins(id, source, image, filter) {
        var layer = {
            id: id,
            type: 'symbol',
            source: source,
            layout: {
                'icon-image': ['case', ['get', 'free'], image + '-free', image],
                'icon-anchor': 'bottom',
                'icon-offset': [0, 2],
                'icon-allow-overlap': true,
                'icon-ignore-placement': true
            }
        };
        if (filter) layer.filter = filter;
        map.addLayer(layer);
    }
    map.addSource('you', { type: 'geojson', data: collection([]) });
    map.addSource('salons', { type: 'geojson', data: collection([]), cluster: true, clusterMaxZoom: C.ownPinZoom - 1, clusterRadius: 46 });
    map.addSource('chosen', { type: 'geojson', data: collection([]) });
    map.addLayer({
        id: 'you',
        type: 'circle',
        source: 'you',
        paint: { 'circle-radius': 8, 'circle-color': C.you, 'circle-stroke-color': C.ring, 'circle-stroke-width': 3 }
    });
    map.addLayer({
        id: 'groups',
        type: 'circle',
        source: 'salons',
        filter: ['has', 'point_count'],
        paint: { 'circle-radius': 19, 'circle-color': C.pin, 'circle-stroke-color': C.ring, 'circle-stroke-width': 3 }
    });
    map.addLayer({
        id: 'group-sizes',
        type: 'symbol',
        source: 'salons',
        filter: ['has', 'point_count'],
        layout: {
            'text-field': ['get', 'point_count_abbreviated'],
            'text-font': ['Map Semibold'],
            'text-size': 15,
            'text-allow-overlap': true,
            'text-ignore-placement': true
        },
        paint: { 'text-color': C.ring }
    });
    pins('pins', 'salons', 'pin', ['!', ['has', 'point_count']]);
    pins('chosen', 'chosen', 'pin-chosen', null);

    function place(id) {
        return salons.filter(function (salon) { return salon.id === id; })[0] || null;
    }
    function draw() {
        map.getSource('salons').setData(collection(salons.filter(function (salon) { return salon !== chosen; })));
        map.getSource('chosen').setData(collection(chosen ? [chosen] : []));
    }
    function go(to, zoom, duration) {
        var move = { center: [to.lon, to.lat], duration: duration };
        if (zoom && map.getZoom() < zoom) move.zoom = zoom;
        map.easeTo(move);
    }
    function select(id) {
        chosen = id ? place(id) : null;
        draw();
    }

    function showSalons(list, fit) {
        var id = chosen && chosen.id;
        salons = list;
        select(id);
        if (!fit || !list.length) return;
        if (list.length === 1) return map.easeTo({ center: [list[0].lon, list[0].lat], zoom: 14, duration: 200 });
        var lats = list.map(function (salon) { return salon.lat; });
        var lons = list.map(function (salon) { return salon.lon; });
        map.fitBounds([
            [Math.min.apply(null, lons), Math.min.apply(null, lats)],
            [Math.max.apply(null, lons), Math.max.apply(null, lats)]
        ], { padding: { top: 80, right: 40, bottom: 40, left: 40 }, maxZoom: 15, duration: 200 });
    }

    map.on('click', function (event) {
        var at = event.point;
        var hit = map.queryRenderedFeatures([[at.x - 6, at.y - 6], [at.x + 6, at.y + 6]], { layers: ['chosen', 'pins', 'groups'] })[0];
        if (!hit) return post({ type: 'mapTap' });
        if (!hit.properties.cluster) {
            select(hit.properties.id);
            if (chosen) go(chosen, 0, 250);
            return post({ type: 'select', id: hit.properties.id });
        }
        map.getSource('salons').getClusterExpansionZoom(hit.properties.cluster_id).then(function (zoom) {
            map.easeTo({ center: hit.geometry.coordinates, zoom: zoom + 0.3, duration: 300 });
        }, function () {});
    });
    // The card of a chosen salon opens under the map: the salon stays in the middle of what is left.
    map.on('resize', function () { if (chosen) go(chosen, 0, 250); });

    return function (command) {
        if (command.type === 'setBranches' && command.branches) showSalons(command.branches, !!command.fit);
        else if (command.type === 'select') {
            select(command.id);
            // From the list: the chosen salon comes into view at street level.
            if (command.focus && chosen) go(chosen, 15, 300);
        } else if (command.type === 'showUser') {
            map.getSource('you').setData(collection([command]));
            go(command, 13, 300);
        }
    };
}`;

/** The client map page (docs/MAP.md): pins in ink with a violet core where there is free time today. Filters, the card and the buttons are native. */
export function buildBranchMapHtml({ locale, title, sources, baseUrl, timeoutMs }: {
    locale: Locale;
    title: string;
    sources: MapSources;
    baseUrl: string | undefined;
    timeoutMs?: number;
}): string {
    return buildMapPage({
        tag: BRANCH_MAP_SOURCE,
        part: PAGE_PART,
        config: {
            // Direction C §5.8: ink pins on a canvas ring, violet = free time today.
            pin: colors.accent.fill,
            ring: colors.surface.canvas,
            free: colors.availability.free,
            you: colors.status.info,
            ownPinZoom: OWN_PIN_ZOOM,
        },
        locale,
        title,
        sources,
        baseUrl,
        start: TOWN_VIEW,
        timeoutMs,
    });
}
