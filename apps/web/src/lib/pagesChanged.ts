/** The window event of `pagesChanged()`; components/FreshPages listens to it. */
export const PAGES_CHANGED_EVENT = 'kezek:pages-changed';

/**
 * Call it after a successful save whose result other pages show too. Back and Forward show a page as the person left it, however old it is:
 * a settings form came back with the values of before, and saving it once more wrote them over the new ones.
 * With `router.push()` call it after the push, so that the page being opened is the one read again.
 */
export function pagesChanged(): void {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(PAGES_CHANGED_EVENT));
}
