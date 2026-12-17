'use client';

import { useEffect, useRef, useState } from 'react';

import { deskPost } from './deskApi';

/** The server closes the screen by itself after 3 minutes (desk_unlock_open); the page does it a little earlier, so that nothing is left on it. */
export const LOCK_MS = 175_000;
const SEND_MS = 20_000;
const WARN_MS = 30_000;

/**
 * Closes the open screen when nobody has touched it. A touch is told to the server at most every 20 seconds, and the time is counted from what the
 * server was told. Returns the seconds left when it is about to close, else null.
 */
export function useAutoLock(request: typeof fetch, close: () => void): number | null {
    const [left, setLeft] = useState<number | null>(null);
    const closing = useRef(close);
    useEffect(() => { closing.current = close; }, [close]);
    useEffect(() => {
        let told = Date.now();
        let touched = told;
        const touch = () => { touched = Date.now(); };
        const tick = () => {
            const now = Date.now();
            // After sleep the timers come late: the time that has passed is what counts.
            if (now - told >= LOCK_MS) return closing.current();
            if (touched > told && now - told >= SEND_MS) {
                told = touched = now;
                void deskPost(request, '/activity');
            }
            const rest = LOCK_MS - (now - told);
            setLeft(rest <= WARN_MS && touched <= told ? Math.ceil(rest / 1000) : null);
        };
        const timer = setInterval(tick, 1000);
        const events = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
        events.forEach((name) => window.addEventListener(name, touch, { passive: true }));
        document.addEventListener('visibilitychange', tick);
        return () => {
            clearInterval(timer);
            events.forEach((name) => window.removeEventListener(name, touch));
            document.removeEventListener('visibilitychange', tick);
        };
    }, [request]);
    return left;
}
