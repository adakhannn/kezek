'use client';

/**
 * Keeps the site language and the signed-in user's saved language (notifications, the app) together (FE-10).
 *
 * POST /api/profile/locale stores it in profiles.preferred_locale. Best effort and fire-and-forget:
 * a failure never blocks the language switch, and a 401 (signed out) is ignored.
 * - savePreferredLocale: an explicit choice in the language switcher; sent unless the session is
 *   known to be signed out.
 * - syncPreferredLocaleForUser: called by the auth listener for the session user (on load and after
 *   sign-in). A language picked in this browser is sent. A language nobody picked here is only the
 *   browser's, so it never replaces the one the account already has (picked in the app or elsewhere):
 *   that one is shown instead; an account without a language gets this one. All of it happens once per
 *   user and language, so a page load normally costs one localStorage read.
 */
export type Locale = 'ru' | 'ky' | 'en';

export function isLocale(value: unknown): value is Locale {
    return value === 'ru' || value === 'ky' || value === 'en';
}

const ROUTE = '/api/profile/locale';
/** `${userId}:${locale}` of the last successful save from this browser. */
const MARKER_KEY = 'kezek_locale_saved';

/** Set when the visitor picked a language in this browser: not the browser's own, not the account's. */
const CHOICE_KEY = 'kezek_locale_chosen';

/** The same for this page when localStorage is blocked. */
let chosenHere = false;

/** undefined until the auth listener reports the session; null when signed out. */
let sessionUserId: string | null | undefined;
let inFlight: string | null = null;

function readMarker(): string | null {
    try {
        return window.localStorage.getItem(MARKER_KEY);
    } catch {
        return null;
    }
}

function writeMarker(value: string) {
    try {
        window.localStorage.setItem(MARKER_KEY, value);
    } catch {
        // Without storage the language is sent again on the next load; nothing breaks.
    }
}

/** The visitor picked a language in the switcher. */
export function rememberLocaleChoice(): void {
    chosenHere = true;
    try {
        window.localStorage.setItem(CHOICE_KEY, '1');
    } catch {
        // chosenHere covers this page.
    }
}

function isLocaleChosen(): boolean {
    if (chosenHere) return true;
    try {
        return window.localStorage.getItem(CHOICE_KEY) !== null;
    } catch {
        return false;
    }
}

async function send(locale: Locale, userId: string | null | undefined): Promise<void> {
    const key = `${userId ?? '?'}:${locale}`;
    if (inFlight === key) return;
    inFlight = key;
    try {
        const response = await fetch(ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            keepalive: true,
            body: JSON.stringify({ locale }),
        });
        if (response.ok && userId) writeMarker(`${userId}:${locale}`);
    } catch {
        // Offline or blocked: the next load or sign-in tries again.
    } finally {
        if (inFlight === key) inFlight = null;
    }
}

/** An explicit language choice. */
export function savePreferredLocale(locale: Locale): void {
    if (typeof window === 'undefined' || sessionUserId === null) return;
    void send(locale, sessionUserId);
}

/** The session user (null when signed out) and the current site language. */
export async function syncPreferredLocaleForUser(userId: string | null, locale: Locale | null, account: {
    /** The account's saved language; null when none, undefined when it cannot be read. */
    readSaved: (userId: string) => Promise<Locale | null | undefined>;
    /** Shows the account's language on this browser. */
    adopt: (locale: Locale) => void;
}): Promise<void> {
    if (typeof window === 'undefined') return;
    sessionUserId = userId;
    if (!userId || !locale) return;
    if (readMarker() === `${userId}:${locale}`) return;
    if (isLocaleChosen()) return send(locale, userId);

    const saved = await account.readSaved(userId).catch(() => undefined);
    // Unreadable: the next load tries again. A choice or another account meanwhile has its own sync.
    if (saved === undefined || isLocaleChosen() || sessionUserId !== userId) return;
    if (saved === null) return send(locale, userId);
    writeMarker(`${userId}:${saved}`);
    if (saved !== locale) account.adopt(saved);
}

/** Test helper: forget the session state of this module. */
export function resetPreferredLocaleSyncForTests(): void {
    sessionUserId = undefined;
    inFlight = null;
    chosenHere = false;
}
