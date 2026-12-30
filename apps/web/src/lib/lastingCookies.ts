/**
 * A cookie that has to outlive the visit. An iPhone forgets in a week without a visit whatever a page has written with document.cookie, and in a day when
 * the page was opened from an advertisement or a social network (webkit.org/tracking-prevention); most clients come back later than that. They found the
 * site in another language again, «Для всех», without the booking they had made as a guest (B-118). What comes with an answer of the server is kept for as
 * long as it says. So the page writes its cookie as before and has the server lay a copy beside it, which is looked at only when the cookie is gone
 * (lib/keptCookies).
 */
let changes = 0;
let asking = false;

/**
 * Stands in the place of a cookie that somebody has taken away: this browser has not forgotten it. Without the mark a question lost with the tab or the
 * connection left the copy alone, and the next page brought back the booking that had just been taken off the home page. That page takes both away.
 */
export const TAKEN_AWAY = '-';
const MARK_SECONDS = 365 * 24 * 60 * 60;

export function readCookie(name: string): string {
    const kept = document.cookie.split('; ').find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';
    if (kept === TAKEN_AWAY) return '';
    try {
        return decodeURIComponent(kept);
    } catch {
        return '';
    }
}

/** One question at a time: the answer to the last one lays the copies of what was written last. */
async function askForCopies(): Promise<void> {
    asking = true;
    // What is written in the same breath goes together.
    await Promise.resolve();
    try {
        for (let copied = 0; copied !== changes;) {
            copied = changes;
            await fetch('/api/keep-cookies', { method: 'POST' });
        }
    } catch {
        // No connection: the browser keeps the cookie as it keeps those of a page, and the next change asks again.
    } finally {
        asking = false;
    }
}

/** An empty value, and one whose time is over, takes the cookie away, and its copy with it. */
export function writeLastingCookie(name: string, value: string, seconds: number): void {
    const wanted = seconds > 0 ? value : '';
    // Nothing has changed: most pages end here.
    if (readCookie(name) === wanted) return;
    const [text, life] = wanted ? [encodeURIComponent(wanted), Math.ceil(seconds)] : [TAKEN_AWAY, MARK_SECONDS];
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${name}=${text}; path=/; max-age=${life}; SameSite=Lax${secure}`;
    changes += 1;
    if (!asking) void askForCopies();
}
