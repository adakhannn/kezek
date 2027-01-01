/** One place that the address search of the map has found (GET /api/map/places, docs/MAP.md). */
export type MapPlace = {
    /** «Ош, улица Узгенская, 205». */
    address: string;
    /** What it is called, when it is more than an address: «Келечек». */
    name: string | null;
    lat: number;
    lon: number;
    /** A house or something with a name. Otherwise only a street or a district is known, and the entrance is marked by hand. */
    exact: boolean;
};

/** What the map does with an answer: puts the mark, only goes there, or lets the person choose. */
export type FoundPlaces =
    | { kind: 'none' }
    | { kind: 'mark' | 'go'; place: MapPlace }
    | { kind: 'choose'; places: MapPlace[] };

/** The best answer comes first. */
export function readFoundPlaces(places: MapPlace[]): FoundPlaces {
    const [first] = places;
    if (!first) return { kind: 'none' };
    if (!first.exact) return { kind: 'go', place: first };
    const exact = places.filter((place) => place.exact);
    return exact.length === 1 ? { kind: 'mark', place: first } : { kind: 'choose', places: exact };
}

/** How near the map comes to a marked place and to a street or a district. */
export const PLACE_ZOOM = { exact: 17, rough: 15 } as const;

/** A search starts with this many letters; the server refuses shorter words too. */
export const MIN_PLACE_WORDS = 3;
export const MAX_PLACE_WORDS = 200;
