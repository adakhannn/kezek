/**
 * Whether a screen that reads the server on a timer should read now (audit A4). A tab that is hidden, or that
 * nobody has touched for IDLE_MS, does not read: every read is a paid Vercel call, and a desk laptop left open
 * for a day would otherwise make thousands of them. The first touch after a pause calls the `onActiveAgain`
 * listeners, so the screen catches up at once instead of on the next tick.
 */
export const IDLE_MS = 10 * 60_000;

const EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'focus'] as const;

let lastActive = Date.now();
let installed = false;
const comebacks = new Set<() => void>();

function mark(): void {
    const wasIdle = Date.now() - lastActive >= IDLE_MS;
    lastActive = Date.now();
    if (wasIdle) comebacks.forEach((listener) => listener());
}

function install(): void {
    if (installed || typeof window === 'undefined') return;
    installed = true;
    for (const name of EVENTS) window.addEventListener(name, mark, { passive: true, capture: true });
}

/** True when the tab is visible and someone used the page in the last IDLE_MS. */
export function shouldPollNow(now: number = Date.now()): boolean {
    install();
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return false;
    return now - lastActive < IDLE_MS;
}

/** Called on the first touch after a pause of IDLE_MS or more. Returns the unsubscribe function. */
export function onActiveAgain(listener: () => void): () => void {
    install();
    comebacks.add(listener);
    return () => { comebacks.delete(listener); };
}

/** For tests. */
export function resetUserActivityForTests(at: number = Date.now()): void {
    lastActive = at;
    comebacks.clear();
}
