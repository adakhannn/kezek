import { isAudienceChoice, type AudienceChoice } from '@shared-client/audience';
import { isUuid } from '@shared-client/validation';

import { readCookie, writeLastingCookie } from '@/lib/lastingCookies';
import type { ShellReminder, ShellRoles } from '@/lib/shellAccount';

/**
 * What this browser remembers about the person who is signed in here, so that a page opened anew is drawn at once and does not wait for the
 * database (W-007). It is for display only, and only until the database has answered (lib/viewerAtHand): the memory never decides what a person may
 * see or do. Two cookies, so that neither writer has to know the other:
 *   * kezek_viewer: what the header, the reminder and «Кому» show; written on every page by ViewerKeeper;
 *   * kezek_visit_ahead: until when the home page has a visit to show. What the visit is, only the database says.
 * Signing out clears both: with the first answer to its page (middleware.ts).
 */
export const SIGN_OUT_PAGE = '/auth/sign-out';
export const VIEWER_COOKIE = 'kezek_viewer';
export const VISIT_AHEAD_COOKIE = 'kezek_visit_ahead';

export const VIEWER_KEEP_SECONDS = 90 * 24 * 60 * 60;
/** Raise it when the meaning of a field changes: what was remembered before is then forgotten. */
const FORMAT = 1;
/** As much as the header has room for. */
const LABEL_MAX = 60;
const CABINETS = [['hasDashboard', 'b'], ['hasStaff', 's'], ['hasAdministrator', 'a'], ['hasAdmin', 'p']] as const;

export type RememberedViewer = {
    userId: string;
    accountLabel: string | null;
    roles: ShellRoles;
    reminder: ShellReminder;
    /** «Кому» of the profile, else of this browser. */
    audience: AudienceChoice | null;
};

/** One text for one state: two of them are compared to find out whether a page was drawn from a memory that is out of date. */
export function viewerToText({ userId, accountLabel, roles, reminder, audience }: RememberedViewer): string {
    const label = accountLabel === null ? null : Array.from(accountLabel).slice(0, LABEL_MAX).join('');
    return JSON.stringify([FORMAT, userId, label, CABINETS.map(([name, letter]) => (roles[name] ? letter : '')).join(''), reminder, audience]);
}

/** Null for anything that this version has not written itself. */
export function viewerFromText(text: string | null | undefined): RememberedViewer | null {
    if (!text) return null;
    try {
        const [format, userId, accountLabel, cabinets, reminder, audience] = JSON.parse(text) as unknown[];
        if (format !== FORMAT || typeof userId !== 'string' || !isUuid(userId) || typeof cabinets !== 'string') return null;
        const has = (letter: string) => cabinets.includes(letter);
        return {
            userId,
            accountLabel: typeof accountLabel === 'string' ? accountLabel : null,
            roles: { hasDashboard: has('b'), hasStaff: has('s'), hasAdministrator: has('a'), hasCabinet: true, hasAdmin: has('p') },
            reminder: reminder === 'name' || reminder === 'telegram' ? reminder : null,
            audience: isAudienceChoice(audience) ? audience : null,
        };
    } catch {
        return null;
    }
}

/** Until when the home page is expected to show a booking: it is not told when the visit ends. */
export const bookingAheadUntil = (startAt: Date | string): number => new Date(startAt).getTime() + 60 * 60_000;

/** Until when (ms) a visit is ahead, whoever's it is; 0 when none is remembered. */
export function visitAheadEnd(text: string | null | undefined): number {
    const seconds = /^[^~]+~(\d{1,11})$/.exec(text ?? '')?.[1];
    return seconds ? Number(seconds) * 1000 : 0;
}

/** The same for this very account. */
export const visitAheadUntil = (text: string | null | undefined, userId: string): number => (text?.startsWith(`${userId}~`) ? visitAheadEnd(text) : 0);

/* ---- in the browser ---- */

const forget = (name: string): void => writeLastingCookie(name, '', 0);

/** The text of viewerToText() for the next page; null when nobody is signed in here. */
export function rememberViewer(text: string | null): void {
    if (text) return writeLastingCookie(VIEWER_COOKIE, text, VIEWER_KEEP_SECONDS);
    forget(VIEWER_COOKIE);
    forget(VISIT_AHEAD_COOKIE);
}

/** A visit of this person is expected on the home page until then; null: none is. Who knows only the nearest of several does not bring the end forward. */
export function rememberVisitAhead(userId: string, expectedUntil: number | null): void {
    if (expectedUntil === null) return forget(VISIT_AHEAD_COOKIE);
    const until = Math.max(expectedUntil, visitAheadUntil(readCookie(VISIT_AHEAD_COOKIE), userId));
    writeLastingCookie(VISIT_AHEAD_COOKIE, `${userId}~${Math.ceil(until / 1000)}`, (until - Date.now()) / 1000);
}

/** The visit that was expected until then will not be. When another one is ahead, the home page finds it all the same. */
export function forgetVisitAhead(userId: string, expectedUntil: number): void {
    if (visitAheadUntil(readCookie(VISIT_AHEAD_COOKIE), userId) === Math.ceil(expectedUntil / 1000) * 1000) forget(VISIT_AHEAD_COOKIE);
}
