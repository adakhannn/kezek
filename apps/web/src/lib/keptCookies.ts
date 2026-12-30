import { AUDIENCE_STORAGE_KEY } from '@shared-client/audience';

import { GUEST_VISITS_COOKIE, guestVisitsKeptUntil } from '@/lib/guestVisits';
import { TAKEN_AWAY } from '@/lib/lastingCookies';
import { LOCALE_COOKIE_NAME } from '@/lib/localeQueryParam';
import type { CookieChange } from '@/lib/sessionRenewal';
import { STAFF_SELECTION_COOKIE } from '@/lib/staffSelection';
import { VIEWER_COOKIE, VIEWER_KEEP_SECONDS, VISIT_AHEAD_COOKIE, visitAheadEnd } from '@/lib/viewerMemory';

/**
 * The cookies that the pages write themselves (lib/lastingCookies tells why) have a copy beside them, written by the server and closed to the scripts of
 * the page. The copy is looked at only when the browser has forgotten the cookie, so it can never take back what somebody has just chosen.
 */
const YEAR_SECONDS = 365 * 24 * 60 * 60;
const secondsUntil = (moment: number) => Math.ceil((moment - Date.now()) / 1000);

/** For how long each of them is meant. */
const KEPT: ReadonlyArray<readonly [name: string, seconds: (value: string) => number]> = [
    [LOCALE_COOKIE_NAME, () => YEAR_SECONDS],
    [AUDIENCE_STORAGE_KEY, () => YEAR_SECONDS],
    [GUEST_VISITS_COOKIE, (value) => secondsUntil(guestVisitsKeptUntil(value))],
    [VIEWER_COOKIE, () => VIEWER_KEEP_SECONDS],
    [VISIT_AHEAD_COOKIE, (value) => secondsUntil(visitAheadEnd(value))],
];

type ReadCookie = (name: string) => string | undefined;

/** Change the ending when a release with copies follows a rollback to one without: that one did not take them away when somebody signed out. */
const copyOf = (name: string): string => `${name}_kept`;
const taken = (name: string): CookieChange => ({ name, value: '', options: { path: '/', maxAge: 0 } });

/**
 * What goes with the person who signs out, the copies too: the next one on a shared browser finds neither the name nor the visits of the one before, and
 * does not inherit the chosen staff card (ARCH-02). The language belongs to the device: it has always outlived a sign-out (localStorage, LanguageProvider).
 */
export const cookiesOfThePersonTaken = (): CookieChange[] => [
    taken(STAFF_SELECTION_COOKIE), ...KEPT.flatMap(([name]) => (name === LOCALE_COOKIE_NAME ? [] : [taken(name), taken(copyOf(name))])),
];

/** What to write so that every cookie which this browser has now has its copy, and nothing else has one. */
export const copiesOfCookies = (read: ReadCookie, secure: boolean): CookieChange[] => KEPT.flatMap(([name, seconds]) => {
    const value = read(name) ?? '';
    const maxAge = value && value !== TAKEN_AWAY ? seconds(value) : 0;
    const copy = maxAge > 0 ? value : '';
    if (copy === (read(copyOf(name)) ?? '')) return [];
    return [{ name: copyOf(name), value: copy, options: { path: '/', maxAge: Math.max(0, maxAge), sameSite: 'lax' as const, secure, httpOnly: true } }];
});

/**
 * What the answer to a page opened anew puts right: a cookie that this browser has forgotten before its time comes back from its copy, one that was taken
 * away goes with its copy, and one that has no copy gets it, whether it was written before there were copies or the question of the page was lost.
 */
export function mendedCookies(read: ReadCookie, secure: boolean): CookieChange[] {
    const restored = KEPT.flatMap(([name, seconds]): CookieChange[] => {
        const held = read(name);
        if (held === TAKEN_AWAY) return [taken(name)];
        const value = held ? undefined : read(copyOf(name));
        const maxAge = value ? seconds(value) : 0;
        return value && maxAge > 0 ? [{ name, value, options: { path: '/', maxAge, sameSite: 'lax', secure } }] : [];
    });
    return [...restored, ...copiesOfCookies((name) => restored.find((cookie) => cookie.name === name)?.value ?? read(name), secure)];
}
