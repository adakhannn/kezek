import { MAX_PLACE_WORDS, type MapPlace } from '@shared-client/mapPlaces';

import { keepAnswer } from '@/lib/keepAnswer';
import { consumeRateLimitBudgets } from '@/lib/rateLimit';
import type { ServerLocale } from '@/lib/serverMessages';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';

/**
 * The address search of the map (docs/MAP.md): Nominatim, the free search over the data of OpenStreetMap.
 *
 * Its rules (https://operations.osmfoundation.org/policies/nominatim/) hold for all people of Kelchi together: one question a second, every
 * question says who asks, answers are kept, and nothing is asked while a person is still typing. It may refuse us at any time; then the place
 * is marked on the map by hand. It gets the words of the address or the point and learns nothing about the person.
 */
const SERVICE = 'https://nominatim.openstreetmap.org';
const QUESTION_MS = 6000;
/** One question a second for everybody, with a little to spare. */
const TURN = { key: 'map-places:turn', maxRequests: 1, windowMs: 1100 };
const WAIT_FOR_TURN_MS = 4500;
const MONTH_SECONDS = 30 * 24 * 3600;
/** About thirteen kilometres to every side: a town without the towns next to it, which have a street of the same name. */
const AROUND = { lat: 0.12, lon: 0.16 };

/** What is not a place to enter but a stretch or an area: known only roughly. */
const ROUGH = new Set(['highway', 'place', 'boundary', 'landuse', 'natural', 'waterway', 'railway', 'route']);

/** What people write in an address and the search does not understand, or what only the client needs to know. */
const WORDS: [RegExp, string][] = [
    [/\([^)]*\)/gu, ' '],
    [/(?<!\p{L})(?:кв|квартира|оф|офис|эт|этаж|каб|кабинет|пав|павильон|подъезд|батир|кабат)\.?\s*№?\s*\d+[\p{L}]?(?!\p{L})/giu, ' '],
    [/(?<!\p{L})\d+\s*-?\s*(?:й\s+)?(?:этаж|кабат)(?!\p{L})/giu, ' '],
    [/(?<!\p{L})(?:[гГ]\.\s*(?=\p{L})|[гГ](?:ород)?\s+(?=\p{Lu}))/gu, ' '],
    [/(?<!\p{L})(?:мкр-?н?|м-н|мк-н|мкрн)\.?(?!\p{L})/giu, 'микрорайон'],
    [/(?<!\p{L})(?:б-р|бул)\.?(?!\p{L})/giu, 'бульвар'],
    [/(?<!\p{L})пер\.?(?!\p{L})/giu, 'переулок'],
    [/(?<!\p{L})(?:д|дом|үй)\.?\s*(?=\d)/giu, ''],
    [/№/gu, ' '],
];

/** People say «улица Масалиева», the map knows «проспект Абсамата Масалиева»: with the right word missing it finds both. */
const STREET_WORD = /(?<!\p{L})(?:улица|ул|проспект|просп|пр-т|пр-кт|пр|көчөсү|көч|проспектиси|street|st|avenue|ave)\.?(?!\p{L})/giu;

const tidy = (text: string) => text.replace(/\s+/g, ' ').replace(/\s*,(?:\s*,)*\s*/g, ', ').replace(/^[,\s]+|[,\s]+$/g, '');

export function searchWords(address: string): string {
    const words = tidy(WORDS.reduce((text, [what, instead]) => text.replace(what, instead), address));
    const named = tidy(words.replace(STREET_WORD, ' '));
    return /\p{L}{2}/u.test(named) ? named : words;
}

const STREET_KINDS = 'улица|проспект|бульвар|переулок|шоссе|проезд|площадь|микрорайон|жилмассив';

/** «Курманжан Датка улица» of the map is «улица Курманжан Датка» of the people; «Узгенская улица» is right as it is. */
export function naturalStreet(street: string): string {
    const behind = new RegExp(`^(.+) (${STREET_KINDS})$`, 'iu').exec(street);
    if (behind && !/(?:ая|яя|-я|ий|ый|ой|ое)$/iu.test(behind[1])) return `${behind[2].toLowerCase()} ${behind[1]}`;
    return new RegExp(`^(?:${STREET_KINDS}) `, 'iu').test(street) ? street[0].toLowerCase() + street.slice(1) : street;
}

type Found = MapPlace & { kind: 'house' | 'street' | 'area'; withoutHouse: string; box: number[] };

function readPlace(raw: unknown): Found | null {
    if (!raw || typeof raw !== 'object') return null;
    const place = raw as { lat?: unknown; lon?: unknown; name?: unknown; category?: unknown; boundingbox?: unknown; address?: unknown };
    const lat = Number(place.lat ?? NaN);
    const lon = Number(place.lon ?? NaN);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const parts = (place.address ?? {}) as Record<string, unknown>;
    const part = (...names: string[]) => names.map((name) => parts[name]).find((value): value is string => typeof value === 'string' && value.trim() !== '') ?? null;

    const called = typeof place.name === 'string' && place.name.trim() ? place.name.trim() : null;
    const house = part('house_number');
    const road = part('road', 'pedestrian');
    const city = part('city', 'town', 'village', 'hamlet')?.replace(/^(?:город|г\.)\s+|\s+шаары$/giu, '') ?? null;
    const rough = !house && ROUGH.has(String(place.category));
    const area = part('neighbourhood', 'quarter', 'suburb', 'residential');
    const where = naturalStreet(road ?? (rough ? called ?? area : area ?? called) ?? '');
    // A town alone is no address.
    if (!where || where === city) return null;
    const withoutHouse = [city, where].filter(Boolean).join(', ');
    return {
        address: house ? `${withoutHouse}, ${house}` : withoutHouse,
        withoutHouse,
        name: !rough && called && called !== where ? called : null,
        lat,
        lon,
        exact: !rough,
        kind: !rough ? 'house' : place.category === 'highway' ? 'street' : 'area',
        box: Array.isArray(place.boundingbox) ? place.boundingbox.map(Number) : [],
    };
}

const plain = ({ address, name, lat, lon, exact }: MapPlace): MapPlace => ({ address, name, lat, lon, exact });

/** Waits until nobody of Kelchi has asked for a second. */
async function takeTurn(): Promise<void> {
    const until = Date.now() + WAIT_FOR_TURN_MS;
    for (;;) {
        const [turn] = await consumeRateLimitBudgets([TURN]);
        if (turn.success) return;
        const wait = Math.max(turn.reset - Date.now(), 50);
        if (turn.unavailable || Date.now() + wait > until) throw new Error('no turn for the address search');
        await new Promise((done) => setTimeout(done, wait));
    }
}

async function ask(path: 'search' | 'reverse', question: Record<string, string>, locale: ServerLocale): Promise<unknown> {
    await takeTurn();
    const url = new URL(`${SERVICE}/${path}`);
    url.search = new URLSearchParams({
        ...question, format: 'jsonv2', addressdetails: '1', 'accept-language': locale === 'ru' ? 'ru' : `${locale},ru`,
    }).toString();
    const answer = await fetch(url, {
        // On our own computers the service is not told whose work it is.
        headers: { 'User-Agent': process.env.NODE_ENV === 'production' ? `Kelchi (+${getPublicSiteOrigin()})` : 'address-search-dev' },
        cache: 'no-store',
        signal: AbortSignal.timeout(QUESTION_MS),
    });
    if (!answer.ok) throw new Error(`the address search answered ${answer.status}`);
    return answer.json();
}

async function search(words: string, near: { lat: number; lon: number } | null, locale: ServerLocale): Promise<Found[]> {
    const around: Record<string, string> = near ? {
        viewbox: [near.lon - AROUND.lon, near.lat + AROUND.lat, near.lon + AROUND.lon, near.lat - AROUND.lat].map((edge) => edge.toFixed(2)).join(','),
        bounded: '1',
    } : {};
    const answer = await ask('search', { q: words, countrycodes: 'kg', limit: '10', ...around }, locale);
    return (Array.isArray(answer) ? answer : []).map(readPlace).filter((place): place is Found => place !== null);
}

async function readPlaces(words: string, lat: number | null, lon: number | null, locale: ServerLocale): Promise<MapPlace[]> {
    // First where the map looks, then the whole country: the same street is in every town.
    let found = lat !== null && lon !== null ? await search(words, { lat, lon }, locale) : [];
    if (found.length === 0) found = await search(words, null, locale);
    if (/\d/.test(words)) {
        // A house was asked for: its district is no answer while the street is known.
        const houses = found.filter((place) => place.kind === 'house');
        const streets = found.filter((place) => place.kind === 'street');
        found = houses.length + streets.length > 0 ? [...houses, ...streets] : found;
    }
    const seen = new Set<string>();
    return found.filter((place) => {
        const key = place.address === place.withoutHouse ? `${place.address} ${place.name ?? ''}` : place.address;
        return seen.has(key) ? false : Boolean(seen.add(key));
    }).slice(0, 5).map(plain);
}

/** The edges of a house on the map are not exact either: about fifteen metres. */
const BESIDE = { lat: 0.00014, lon: 0.00018 };

/**
 * The address of a point; none where the map knows no street. Throws when the service does not answer.
 * Never kept: the point may be where a person stands, and the privacy policy says that we do not store that.
 */
export async function findAddressAt(point: { lat: number; lon: number }, locale: ServerLocale): Promise<MapPlace[]> {
    const lat = Number(point.lat.toFixed(5));
    const lon = Number(point.lon.toFixed(5));
    const place = readPlace(await ask('reverse', { lat: String(lat), lon: String(lon), zoom: '18', layer: 'address' }, locale));
    if (!place) return [];
    // The nearest house that the map knows may be the neighbour's: its number counts only on the spot.
    const [south, north, west, east] = place.box;
    const onTheSpot = lat > south - BESIDE.lat && lat < north + BESIDE.lat && lon > west - BESIDE.lon && lon < east + BESIDE.lon;
    return [{ address: onTheSpot ? place.address : place.withoutHouse, name: null, lat, lon, exact: onTheSpot && place.exact }];
}

const placesByWords = keepAnswer(readPlaces, { name: 'map-places-v1', seconds: MONTH_SECONDS, tag: 'map-places' });

/** Places for the words of an address, the best first; none when the map does not know it. Throws when the service does not answer. */
export async function findPlaces(address: string, near: { lat: number; lon: number } | null, locale: ServerLocale): Promise<MapPlace[]> {
    const words = searchWords(address).slice(0, MAX_PLACE_WORDS).toLowerCase();
    // Rounded, so that the same question from a map moved a little is not asked again.
    return words ? placesByWords(words, near && Number(near.lat.toFixed(1)), near && Number(near.lon.toFixed(1)), locale) : [];
}
