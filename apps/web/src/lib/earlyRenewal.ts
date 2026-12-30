/**
 * The page was shown before the session of this browser was renewed (the middleware did not hold it up, W-007). Its first words ask the server for the
 * new cookies, long before the scripts of the site have arrived: a tiny inline script of the layout, like the one of the language control. It has no
 * `keepalive`: leaving the page (above all, signing out) also calls the request off, so it cannot bring back a session that has just been ended.
 */
type RenewalWindow = Window & { __kezekRenewal?: Promise<unknown> };

export const EARLY_RENEWAL_SCRIPT = "window.__kezekRenewal=fetch('/api/auth/renew',{method:'POST'}).catch(function(){})";

/** Longer than a renewal ever took; a request that hangs must not keep the page without its session. */
const PATIENCE_MS = 5_000;

/** Resolves at once when nothing was asked for. Whoever starts the Supabase client waits here, or it would renew the same session a second time. */
export async function earlyRenewalDone(): Promise<void> {
    const renewal = (window as RenewalWindow).__kezekRenewal;
    if (!renewal) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([renewal, new Promise((resolve) => { timer = setTimeout(resolve, PATIENCE_MS); })]);
    clearTimeout(timer);
}
