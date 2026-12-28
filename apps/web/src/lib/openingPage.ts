/**
 * The page the site is opening right now (B-101). The router keeps the old page on the screen until the new one is
 * ready, so a slow page looked like a tap that did nothing: people tapped again, and every tap asked the server for the
 * whole page once more. The router reports each navigation (instrumentation-client.ts), OpeningLine shows it and says
 * when it is over, IntentLink does not start the same one twice.
 */
export type Opening = { address: string; since: number };

/** A request can also be lost on the way: after this long one more press may ask for the page again. */
export const REPEAT_AFTER_MS = 8_000;

let show: ((opening: Opening) => void) | null = null;
let current: Opening | null = null;

const absolute = (address: string) => new URL(address, window.location.href);

/** Called by the router inside the transition of the navigation. */
export function navigationStarted(address: string, kind: 'push' | 'replace' | 'traverse') {
    const next = absolute(address);
    // A page that rewrites its own query (a filter, a step of a booking) has shown the change already.
    if (kind === 'replace' && next.pathname === window.location.pathname) return;
    show?.({ address: next.href, since: Date.now() });
}

/** True while this very address is being opened. */
export function isOpening(address: string) {
    return current !== null && Date.now() - current.since < REPEAT_AFTER_MS && current.address === absolute(address).href;
}

/** The one place that shows the opening page. */
export function connectOpening(listener: (opening: Opening) => void) {
    show = listener;
    return () => { show = null; current = null; };
}

export function setOpening(opening: Opening | null) {
    current = opening;
}
