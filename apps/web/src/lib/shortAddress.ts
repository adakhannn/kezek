/**
 * The short line of an address for lists (client design finding 13): street and house, without the
 * country, region, city, district and village parts a geocoder puts in front. Display only — the
 * stored address does not change, and the full text stays available for details and screen readers.
 */
const ADMINISTRATIVE_PART =
    /(кыргызстан|kyrgyz|област|облус|район|аймак|айыл|город|шаар|республик|подчинени|село|г\.\s|^г\s|^ош$|^osh$|^бишкек$|^bishkek$|city|region|district|province)/i;

export function shortAddress(address: string | null | undefined): string | null {
    const full = address?.trim();
    if (!full) return null;
    const parts = full
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
    if (parts.length <= 2) return parts.join(', ');
    const local = parts.filter((part) => !ADMINISTRATIVE_PART.test(part));
    if (local.length === 0) return parts.slice(-2).join(', ');
    return local.slice(-2).join(', ');
}
