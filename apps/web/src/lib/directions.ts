export type MapPlace = { address?: string | null; lat?: number | null; lon?: number | null };

function placeQuery({ address, lat, lon }: MapPlace): string | null {
    if (typeof lat === 'number' && typeof lon === 'number' && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return `${lat},${lon}`;
    return address?.trim() || null;
}

/** Directions to a place (as the app: a universal Google Maps link, the app opens when installed). Null when nobody knows where it is. */
export function directionsUrl(place: MapPlace): string | null {
    const query = placeQuery(place);
    return query ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}` : null;
}

export function mapUrl(place: MapPlace): string | null {
    const query = placeQuery(place);
    return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : null;
}
