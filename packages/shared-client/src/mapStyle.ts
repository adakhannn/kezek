import type { VisitLocale } from './visitFormat';

/**
 * How the map of Kelchi looks (docs/MAP.md): the data of OpenStreetMap drawn in our own quiet colours, the same on the website and in the app. The places
 * of Kelchi must be the loudest thing on it, so everything else is pale, and the salons of others are not named.
 *
 * There are no fonts and no pictures to load: without `glyphs` the map draws its labels with the letters of the phone itself (Kyrgyz ones included), and the
 * weight is read from the name of the font.
 */

/** Where the map gets its data: OpenFreeMap gives it to everybody, without a key and without a price, and promises nothing. What to do if it ends: docs/MAP.md. */
export const MAP_TILES_URL = 'https://tiles.openfreemap.org/planet';

/** The library that draws the map, served by our own website to its pages and to the app (scripts/copy-map-library.mjs). */
export const MAP_LIBRARY_PATH = '/vendor/maplibre-gl/6.23.1';

/** The whole of Osh on a phone: where a map opens that has nothing better to show. */
export const TOWN_VIEW = { lat: 40.5146, lon: 72.803, zoom: 11.3 } as const;

/** As much of the style specification of MapLibre as is used here; the package itself is not needed to write it. */
export type MapStyleLayer = {
    id: string;
    type: 'background' | 'fill' | 'line' | 'symbol';
    source?: string;
    'source-layer'?: string;
    minzoom?: number;
    maxzoom?: number;
    filter?: unknown[];
    layout?: Record<string, unknown>;
    paint?: Record<string, unknown>;
};
export type MapStyle = {
    version: 8;
    sources: Record<string, { type: 'vector'; url: string }>;
    layers: MapStyleLayer[];
};

type Palette = {
    land: string;
    /** Where people live: seen from afar, before the houses appear. */
    town: string;
    /** Schools, hospitals, markets: the ground of something big. */
    yard: string;
    green: string;
    water: string;
    building: string;
    buildingEdge: string;
    road: string;
    roadEdge: string;
    mainRoad: string;
    mainRoadEdge: string;
    path: string;
    rail: string;
    border: string;
    /** Names of towns and big streets, of ordinary streets, of landmarks; the numbers of houses. */
    strong: string;
    text: string;
    quiet: string;
    waterText: string;
    halo: string;
};

const LIGHT: Palette = {
    land: '#f1f2f4', town: '#e8eaee', yard: '#e9ebee', green: '#d9ead9', water: '#b9d9ee', building: '#e1e4e9', buildingEdge: '#d2d6dd',
    road: '#ffffff', roadEdge: '#d9dde3', mainRoad: '#ffedc7', mainRoadEdge: '#e9cf98', path: '#c9ced6', rail: '#c4c9d1', border: '#a9b0bb',
    strong: '#2b3038', text: '#565d69', quiet: '#7b8390', waterText: '#4a7c9c', halo: '#ffffff',
};
const DARK: Palette = {
    land: '#14161b', town: '#1b1e25', yard: '#191c22', green: '#16231b', water: '#12283a', building: '#1f232a', buildingEdge: '#2a2f38',
    road: '#343a45', roadEdge: '#101217', mainRoad: '#4d4737', mainRoadEdge: '#101217', path: '#323843', rail: '#383f4b', border: '#4a515d',
    strong: '#dfe3ea', text: '#a3abb8', quiet: '#7d8594', waterText: '#5f93b6', halo: '#14161b',
};

const REGULAR = ['Map Regular'];
const MEDIUM = ['Map Medium'];
const SEMIBOLD = ['Map Semibold'];

/** Grows with the map: about twice as wide with every step nearer. */
const widening = (...stops: number[]) => ['interpolate', ['exponential', 1.6], ['zoom'], ...stops];
const growing = (...stops: number[]) => ['interpolate', ['linear'], ['zoom'], ...stops];

const MINOR = ['minor', 'service', 'track', 'busway', 'raceway'];
const MIDDLE = ['tertiary', 'secondary'];
const MAIN = ['primary', 'trunk', 'motorway'];
const isOneOf = (key: string, values: readonly string[]) => ['match', ['get', key], [...values], true, false];

/** What people name when they explain the way, by how far it is seen from. */
const FAR_LANDMARKS = ['hospital', 'college', 'stadium', 'museum', 'zoo', 'railway', 'town_hall', 'attraction', 'theatre', 'cinema', 'castle', 'theme_park'];
const NEAR_LANDMARKS = [...FAR_LANDMARKS, 'school', 'park', 'garden', 'library', 'place_of_worship', 'police', 'post', 'fire_station', 'cemetery', 'bank', 'grocery', 'pharmacy', 'fuel', 'bus', 'lodging'];
/** Not landmarks, or the same kind of places as those of Kelchi: two pins for one door would only confuse. */
const NOT_NAMED = ['hairdresser', 'beauty', 'massage', 'tattoo', 'cosmetics', 'spa', 'gate', 'lift_gate', 'bollard', 'cycle_barrier', 'stile', 'toilets', 'waste_basket', 'recycling',
    'parking', 'bicycle_parking', 'motorcycle_parking', 'atm', 'bench', 'drinking_water', 'swimming_pool', 'entrance', 'subway_entrance'];

/** The name in the language of the page. OpenStreetMap writes Osh in Russian and in Kyrgyz, and the free data has no separate Kyrgyz name. */
function nameIn(locale: VisitLocale): unknown[] {
    if (locale === 'ru') return ['coalesce', ['get', 'name:ru'], ['get', 'name']];
    if (locale === 'en') return ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']];
    return ['coalesce', ['get', 'name:ky'], ['get', 'name']];
}

export function buildMapStyle({ locale, dark, tilesUrl = MAP_TILES_URL }: { locale: VisitLocale; dark: boolean; tilesUrl?: string }): MapStyle {
    const c = dark ? DARK : LIGHT;
    const name = nameIn(locale);
    const layer = (id: string, type: 'fill' | 'line' | 'symbol', from: string, rest: Omit<MapStyleLayer, 'id' | 'type' | 'source' | 'source-layer'>): MapStyleLayer =>
        ({ id, type, source: 'map', 'source-layer': from, ...rest });
    const road = (id: string, classes: readonly string[], color: string, width: unknown, minzoom: number): MapStyleLayer =>
        layer(id, 'line', 'transportation', {
            minzoom,
            filter: isOneOf('class', classes),
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': color, 'line-width': width },
        });
    const label = (color: string, halo = 1.4) => ({ 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': halo });
    const landmarks = (id: string, minzoom: number, maxzoom: number | undefined, filter: unknown[]): MapStyleLayer =>
        layer(id, 'symbol', 'poi', {
            minzoom,
            ...(maxzoom ? { maxzoom } : {}),
            filter: ['all', ['has', 'name'], ['!', isOneOf('class', NOT_NAMED)], ['!', isOneOf('subclass', NOT_NAMED)], filter],
            layout: {
                // The dot stands on the place and belongs to the name: where the name does not fit, there is no dot either.
                'text-field': ['concat', '•\n', name],
                'text-font': MEDIUM,
                'text-size': growing(14, 10.5, 18, 12),
                'text-anchor': 'top',
                'text-offset': [0, -0.65],
                'text-line-height': 1.1,
                'text-max-width': 9,
                'text-padding': 6,
                'symbol-sort-key': ['get', 'rank'],
            },
            paint: label(c.quiet, 1.2),
        });

    return {
        version: 8,
        sources: { map: { type: 'vector', url: tilesUrl } },
        layers: [
            { id: 'land', type: 'background', paint: { 'background-color': c.land } },
            layer('towns', 'fill', 'landuse', {
                maxzoom: 15,
                filter: isOneOf('class', ['residential', 'suburb', 'quarter', 'neighbourhood']),
                paint: { 'fill-color': c.town, 'fill-opacity': growing(12, 1, 14.5, 0) },
            }),
            layer('yards', 'fill', 'landuse', {
                minzoom: 12,
                filter: isOneOf('class', ['school', 'kindergarten', 'university', 'college', 'hospital', 'retail', 'commercial', 'industrial', 'military', 'railway', 'library']),
                paint: { 'fill-color': c.yard },
            }),
            layer('grass', 'fill', 'landcover', { filter: isOneOf('class', ['grass', 'wood']), paint: { 'fill-color': c.green, 'fill-opacity': growing(8, 0.5, 13, 1) } }),
            layer('green-yards', 'fill', 'landuse', {
                minzoom: 12,
                filter: isOneOf('class', ['cemetery', 'pitch', 'playground', 'stadium', 'zoo', 'theme_park']),
                paint: { 'fill-color': c.green },
            }),
            layer('parks', 'fill', 'park', { filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': c.green, 'fill-opacity': growing(8, 0.4, 13, 0.8) } }),
            layer('water', 'fill', 'water', { paint: { 'fill-color': c.water } }),
            layer('rivers', 'line', 'waterway', {
                minzoom: 9,
                filter: isOneOf('class', ['river', 'canal']),
                layout: { 'line-cap': 'round', 'line-join': 'round' },
                paint: { 'line-color': c.water, 'line-width': widening(9, 0.8, 14, 2.5, 18, 12) },
            }),
            layer('buildings', 'fill', 'building', {
                minzoom: 13.5,
                paint: { 'fill-color': c.building, 'fill-outline-color': c.buildingEdge, 'fill-opacity': growing(13.5, 0, 14.5, 1) },
            }),
            layer('paths', 'line', 'transportation', {
                minzoom: 15,
                filter: isOneOf('class', ['path', 'pedestrian']),
                layout: { 'line-cap': 'round', 'line-join': 'round' },
                paint: { 'line-color': c.path, 'line-width': widening(15, 0.8, 18, 2.5), 'line-dasharray': [2, 2] },
            }),
            layer('rails', 'line', 'transportation', {
                minzoom: 11,
                filter: isOneOf('class', ['rail', 'transit']),
                paint: { 'line-color': c.rail, 'line-width': widening(11, 0.7, 18, 3) },
            }),
            // The edges of all the streets first, so that crossings are open and not fenced off.
            road('minor-edges', MINOR, c.roadEdge, widening(13, 1.5, 15, 4.6, 18, 19), 13),
            road('middle-edges', MIDDLE, c.roadEdge, widening(11, 1.4, 14, 5, 18, 26), 11),
            road('main-edges', MAIN, c.mainRoadEdge, widening(7, 1, 12, 3.6, 14, 7, 18, 31), 7),
            road('minor-roads', MINOR, c.road, widening(11, 0.4, 13, 0.9, 15, 3.2, 18, 16), 11),
            road('middle-roads', MIDDLE, c.road, widening(10, 0.5, 14, 3.6, 18, 23), 10),
            road('main-roads', MAIN, c.mainRoad, widening(6, 0.6, 12, 2.4, 14, 5.4, 18, 28), 6),
            layer('borders', 'line', 'boundary', {
                filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
                paint: { 'line-color': c.border, 'line-width': growing(4, 0.7, 12, 1.6), 'line-dasharray': [4, 2] },
            }),
            layer('street-names', 'symbol', 'transportation_name', {
                minzoom: 13,
                filter: ['all', ['has', 'name'], isOneOf('class', [...MINOR, ...MIDDLE, ...MAIN])],
                layout: {
                    'symbol-placement': 'line',
                    'symbol-spacing': 260,
                    'text-field': name,
                    'text-font': MEDIUM,
                    'text-size': ['interpolate', ['linear'], ['zoom'], 13, ['match', ['get', 'class'], MAIN, 11, 10], 18, ['match', ['get', 'class'], MAIN, 15, 13]],
                    'text-rotation-alignment': 'map',
                },
                paint: label(c.text, 1.6),
            }),
            layer('river-names', 'symbol', 'waterway', {
                minzoom: 13,
                filter: ['all', ['has', 'name'], ['==', ['get', 'class'], 'river']],
                layout: { 'symbol-placement': 'line', 'symbol-spacing': 400, 'text-field': name, 'text-font': MEDIUM, 'text-size': 11, 'text-letter-spacing': 0.1 },
                paint: label(c.waterText),
            }),
            layer('house-numbers', 'symbol', 'housenumber', {
                minzoom: 17,
                layout: { 'text-field': ['get', 'housenumber'], 'text-font': REGULAR, 'text-size': growing(17, 10, 19, 13), 'text-padding': 3 },
                paint: label(c.quiet, 1),
            }),
            landmarks('far-landmarks', 14.5, 15.5, isOneOf('class', FAR_LANDMARKS)),
            landmarks('near-landmarks', 15.5, 16.8, isOneOf('class', NEAR_LANDMARKS)),
            landmarks('landmarks', 16.8, undefined, ['<=', ['get', 'rank'], 400]),
            layer('districts', 'symbol', 'place', {
                minzoom: 11,
                maxzoom: 16,
                filter: isOneOf('class', ['suburb', 'quarter', 'neighbourhood', 'hamlet']),
                layout: { 'text-field': name, 'text-font': MEDIUM, 'text-size': growing(11, 10.5, 15, 13), 'text-max-width': 8, 'text-letter-spacing': 0.03 },
                paint: label(c.quiet, 1.6),
            }),
            layer('villages', 'symbol', 'place', {
                minzoom: 9,
                maxzoom: 15,
                filter: isOneOf('class', ['village', 'town']),
                layout: { 'text-field': name, 'text-font': MEDIUM, 'text-size': growing(9, 10.5, 14, 14), 'text-max-width': 8 },
                paint: label(c.text, 1.6),
            }),
            layer('cities', 'symbol', 'place', {
                maxzoom: 14,
                filter: isOneOf('class', ['city', 'state', 'country']),
                layout: { 'text-field': name, 'text-font': SEMIBOLD, 'text-size': growing(4, 11, 12, 20), 'text-max-width': 8, 'symbol-sort-key': ['get', 'rank'] },
                paint: label(c.strong, 2),
            }),
        ],
    };
}
