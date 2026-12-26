const FLAG = (bizId: string) => `kezek:launch:${bizId}`;

/**
 * Whether this browser is setting the business up. The home knows it (nobody can be booked yet) and leaves the mark here, so that the
 * pages of a working business ask the server nothing after a save.
 */
export function setLaunching(bizId: string, launching: boolean): void {
    try {
        if (launching) window.localStorage.setItem(FLAG(bizId), '1');
        else window.localStorage.removeItem(FLAG(bizId));
    } catch {
        // No storage: the home still shows the steps.
    }
}

export function isLaunching(bizId: string): boolean {
    try {
        return window.localStorage.getItem(FLAG(bizId)) === '1';
    } catch {
        return false;
    }
}
