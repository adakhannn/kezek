/**
 * A tap on the language control while the page is still loading (B-004): React is not there to hear it yet, so a tiny
 * inline script of the layout remembers it and LanguageSwitcher opens its list as soon as it starts. Forgotten after 20 s:
 * a list that opens long after the tap would only be in the way.
 */
const LIFETIME_MS = 20_000;

type EarlyTapWindow = Window & { __kezekLanguageTap?: number | null };

export const EARLY_LANGUAGE_TAP_SCRIPT = `document.addEventListener('click',function(e){var t=e.target;if(window.__kezekLanguageTap!==null&&t&&t.closest&&t.closest('[data-testid="language-trigger"]'))window.__kezekLanguageTap=Date.now()},true)`;

/** Was the control tapped before it worked? From here on the script stays silent: the control hears its own taps. */
export function takeEarlyLanguageTap(): boolean {
    const holder = window as EarlyTapWindow;
    const at = holder.__kezekLanguageTap;
    holder.__kezekLanguageTap = null;
    return typeof at === 'number' && Date.now() - at < LIFETIME_MS;
}
