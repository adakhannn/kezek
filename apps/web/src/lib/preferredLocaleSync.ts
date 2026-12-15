'use client';

/**
 * Keeps the site language and the signed-in user's saved language (notifications, the app) together (FE-10).
 *
 * POST /api/profile/locale stores it in profiles.preferred_locale. Best effort and fire-and-forget:
 * a failure never blocks the language switch, and a 401 (signed out) is ignored.
 * - savePreferredLocale: an explicit choice in the language switcher; sent unless the session is
 *   known to be signed out.
 * - syncPreferredLocaleForUser: called by the auth listener for the session user (on load and after
 *   sign-in). A language this person picked in this browser is sent. Any other language never replaces
 *   the one the account already has (picked in the app or elsewhere): that one is shown instead. An
 *   account without a language gets the browser's, but not a language left by another account. All of
 *   it happens once per user and language, so a page load normally costs one localStorage read.
 *
 * A browser can be shared, so a choice belongs to the person who made it: the signed-in user, or
 * nobody yet (picked signed out, for example on the sign-in page) until the next sign-in claims it.
 */
export type Locale = 'ru' | 'ky' | 'en';

export function isLocale(value: unknown): value is Locale {
    return value === 'ru' || value === 'ky' || value === 'en';
}

const ROUTE = '/api/profile/locale';
/** `${userId}:${locale}` of the last successful save from this browser. */
const MARKER_KEY = 'kezek_locale_saved';

/** The last language picked in this browser's switcher, as JSON. The first release stored a bare '1'. */
const CHOICE_KEY = 'kezek_locale_chosen';

/**
 * owner: the user who picked it; null when picked signed out and not claimed by a sign-in yet.
 * sent: the profile has it. It is not sent again, or it would undo a language picked later in the app.
 */
type LocaleChoice = { locale: Locale; owner: string | null; sent?: boolean };

/** The language last taken from an account's profile: it is that person's, not the browser's. */
const ADOPTED_KEY = 'kezek_locale_adopted';

/** undefined until the auth listener reports the session; null when signed out. */
let sessionUserId: string | null | undefined;
let inFlight: string | null = null;

/** What could not be stored (localStorage is blocked): it lasts for this page. */
const pageStore = new Map<string, string>();

function read(key: string): string | null {
    try {
        return window.localStorage.getItem(key) ?? pageStore.get(key) ?? null;
    } catch {
        return pageStore.get(key) ?? null;
    }
}

function write(key: string, value: string | null) {
    pageStore.delete(key);
    try {
        if (value === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, value);
    } catch {
        if (value !== null) pageStore.set(key, value);
    }
}

function readChoice(): LocaleChoice | null {
    try {
        const value = JSON.parse(read(CHOICE_KEY) ?? 'null') as Partial<LocaleChoice> | null;
        // The old '1' does not say which language or whose: no proven choice.
        if (!isLocale(value?.locale)) return null;
        return { locale: value.locale, owner: typeof value.owner === 'string' ? value.owner : null, sent: value.sent === true };
    } catch {
        return null;
    }
}

function writeChoice(choice: LocaleChoice) {
    write(CHOICE_KEY, JSON.stringify(choice));
}

/** The language the page's own address asks for (?lang=, see localeQueryParam.ts). */
function linkLocale(): string | null {
    return new URLSearchParams(window.location.search).get('lang')?.trim().toLowerCase() ?? null;
}

/** The visitor picked a language in the switcher. */
export function rememberLocaleChoice(locale: Locale): void {
    if (linkLocale() !== null) {
        // The refresh after the pick asks for this address again, and its ?lang= would undo the pick.
        const url = new URL(window.location.href);
        url.searchParams.delete('lang');
        // null: Next.js then updates its own address too; given its own state it would not.
        window.history.replaceState(null, '', url);
    }
    writeChoice({ locale, owner: sessionUserId ?? null });
    write(ADOPTED_KEY, null);
}

/**
 * The choice behind the language shown. When the language came from elsewhere since (a ?lang= link,
 * an account), the older choice is over: it must not come back when that language is shown again.
 */
function currentChoice(locale: Locale): LocaleChoice | null {
    const choice = readChoice();
    if (choice && choice.locale !== locale) {
        write(CHOICE_KEY, null);
        return null;
    }
    return choice;
}

/** guess: the browser's language, which nobody picked; the server saves it only to an account without one. */
async function send(locale: Locale, userId: string | null | undefined, guess = false): Promise<void> {
    const key = `${userId ?? '?'}:${locale}`;
    if (inFlight === key) return;
    inFlight = key;
    try {
        const response = await fetch(ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'same-origin',
            keepalive: true,
            body: JSON.stringify(guess ? { locale, ifEmpty: true } : { locale }),
        });
        if (!response.ok || !userId) return;
        if (guess) {
            const answer = (await response.json().catch(() => null)) as { data?: { locale?: unknown } } | null;
            // The account got another language meanwhile: the next load reads and shows it.
            if (isLocale(answer?.data?.locale) && answer.data.locale !== locale) return;
        }
        write(MARKER_KEY, `${userId}:${locale}`);
        const choice = readChoice();
        if (choice?.owner === userId && choice.locale === locale) writeChoice({ ...choice, sent: true });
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
    if (!locale) return;
    const choice = currentChoice(locale);
    if (!userId) return;
    if (choice && !choice.sent && (choice.owner === null || choice.owner === userId)) {
        // Claimed before it is sent: whoever signs in next does not get it.
        writeChoice({ locale, owner: userId });
        void send(locale, userId);
        return;
    }
    if (read(MARKER_KEY) === `${userId}:${locale}`) return;
    // The link asked for this language: it is shown, and it is neither saved nor replaced here.
    if (linkLocale() === locale) return;

    const before = read(CHOICE_KEY);
    const saved = await account.readSaved(userId).catch(() => undefined);
    // Unreadable: the next load tries again. A choice or another account meanwhile has its own sync.
    if (saved === undefined || read(CHOICE_KEY) !== before || sessionUserId !== userId) return;
    if (saved === null) {
        // Another person's language, picked or adopted here: this account stays without one.
        if ((choice && choice.owner !== userId) || read(ADOPTED_KEY) === locale) return;
        void send(locale, userId, true);
        return;
    }
    write(MARKER_KEY, `${userId}:${saved}`);
    if (saved === locale) return;
    write(ADOPTED_KEY, saved);
    account.adopt(saved);
}

/** Test helper: forget the session state of this module. */
export function resetPreferredLocaleSyncForTests(): void {
    sessionUserId = undefined;
    inFlight = null;
    pageStore.clear();
}
