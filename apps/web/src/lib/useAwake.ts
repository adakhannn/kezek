'use client';

import { useEffect } from 'react';

/** The screen does not go dark while a QR code waits for a camera. A browser that cannot promise it is no reason to say anything. */
export function useAwake(): void {
    useEffect(() => {
        let lock: WakeLockSentinel | null = null;
        let over = false;
        const ask = () => {
            if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
            navigator.wakeLock.request('screen').then((next) => { if (over) void next.release(); else lock = next; }, () => undefined);
        };
        ask();
        // The browser lets it go whenever the page is hidden.
        document.addEventListener('visibilitychange', ask);
        return () => { over = true; document.removeEventListener('visibilitychange', ask); void lock?.release().catch(() => undefined); };
    }, []);
}
