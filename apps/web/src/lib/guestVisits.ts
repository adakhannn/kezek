import { readCookie, writeLastingCookie } from './lastingCookies';

/**
 * The bookings made in this browser without an account. A guest had nothing but the link of the booking page, so the way back to «Когда
 * мне приходить?» was lost with the tab. The cookie keeps only the ids of the bookings and when each ends; the home page and «Мои записи»
 * read the rest by the receipt that the link itself opens. «Убрать с главной» takes a booking out.
 */
export const GUEST_VISITS_COOKIE = 'kezek_guest_visit';

const MAX_VISITS = 4;
/** The salon can move a visit to a later day and the cookie does not hear of it: the id stays a while, the receipt tells the real time. */
const KEEP_AFTER_END_MS = 14 * 24 * 60 * 60_000;
const VISIT = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})~(\d{1,11})$/i;

export type GuestVisit = { id: string; endsAt: number };

/** In the order they were made; what is long over, or is not a visit at all, is left out. */
export function parseGuestVisits(value: string | null | undefined, now: number = Date.now()): GuestVisit[] {
    return (value ?? '').split('.').flatMap((part) => {
        const match = VISIT.exec(part);
        const endsAt = Number(match?.[2]) * 1000;
        return match && endsAt + KEEP_AFTER_END_MS > now ? [{ id: match[1].toLowerCase(), endsAt }] : [];
    }).slice(-MAX_VISITS);
}

/** Until when (ms) the cookie is worth keeping; 0 for one that holds no visit. */
export const guestVisitsKeptUntil = (value: string | null | undefined): number => Math.max(0, ...parseGuestVisits(value).map(({ endsAt }) => endsAt + KEEP_AFTER_END_MS));

const readVisits = (): GuestVisit[] => parseGuestVisits(readCookie(GUEST_VISITS_COOKIE));

function writeVisits(visits: readonly GuestVisit[]): void {
    const kept = visits.slice(-MAX_VISITS);
    const value = kept.map(({ id, endsAt }) => `${id}~${Math.ceil(endsAt / 1000)}`).join('.');
    writeLastingCookie(GUEST_VISITS_COOKIE, value, (guestVisitsKeptUntil(value) - Date.now()) / 1000);
}

/**
 * In the browser, on the booking's own page: right after it was made there (`created`), and later only to move the end of a visit this
 * browser already knows. Somebody who was sent the link does not get a stranger's visit on their home page.
 */
export function rememberGuestVisit({ id, endsAt }: GuestVisit, created: boolean): void {
    const visits = readVisits();
    const visit = { id: id.toLowerCase(), endsAt };
    if (visits.some((known) => known.id === visit.id)) writeVisits(visits.map((known) => (known.id === visit.id ? visit : known)));
    else if (created) writeVisits([...visits, visit]);
}

export function forgetGuestVisit(id: string): void {
    writeVisits(readVisits().filter((visit) => visit.id !== id.toLowerCase()));
}
