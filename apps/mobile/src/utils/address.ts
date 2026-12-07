/**
 * The short line of an address for lists (client design, finding 13): geocoder strings run from the
 * region down to the house («город республиканского подчинения Ош, Толойконский айылный аймак, село
 * …, улица Ленина, 12»), so a list shows only the last two parts («улица Ленина, 12»). Display only;
 * the full address stays in the data, on details and in accessibility labels.
 */
export function shortAddress(address: string | null | undefined): string | null {
    const value = (address ?? '').trim();
    if (!value) return null;
    const parts = value.split(',').map((part) => part.trim()).filter(Boolean);
    if (parts.length <= 2) return parts.join(', ');
    return parts.slice(-2).join(', ');
}
