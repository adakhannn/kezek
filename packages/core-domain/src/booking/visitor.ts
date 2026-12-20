const NAME = /^\p{L}[\p{L}\p{M}' \u2019-]*$/u;

export const PERSON_NAME_MAX = 60;

/**
 * A person's name as typed: letters, spaces, hyphen and apostrophe, at most 60; null when invalid. For a booking made for
 * someone else it is `visitor_name` (create_confirmed_booking, 20261231380000).
 */
export function normalizePersonName(raw: string): string | null {
    const name = raw.trim().replace(/\s+/g, ' ');
    return name.length >= 1 && name.length <= PERSON_NAME_MAX && NAME.test(name) ? name : null;
}
