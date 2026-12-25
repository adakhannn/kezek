/** «Пожелание к записи», bookings.client_note (20261231760000): the longest one, counted as a text field counts. */
export const CLIENT_NOTE_MAX = 300;

/** What the client asks of the business with this visit, as it is stored: one line; null when nothing is typed. */
export function normalizeClientNote(raw: string): string | null {
    return raw.replace(/[\s\p{Cc}]+/gu, ' ').trim() || null;
}
