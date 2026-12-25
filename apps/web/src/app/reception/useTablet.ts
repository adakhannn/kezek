'use client';

import { useEffect, useRef, useState } from 'react';

import { adoptLocale, useLanguage } from '@/app/_components/i18n/LanguageProvider';
import type { DeskLocale } from '@/lib/reception/doorTypes';

const LANGUAGE_KEY = 'kezek_desk_lang';
const BUILD_KEY = 'kezek_desk_build';
const isLocale = (value: unknown): value is DeskLocale => value === 'ru' || value === 'ky' || value === 'en';
function kept(store: () => Storage, key: string): string | null {
    try { return store().getItem(key); } catch { return null; }
}
function keep(store: () => Storage, key: string, value: string | null) {
    try { if (value === null) store().removeItem(key); else store().setItem(key, value); } catch { /* A closed storage: the page still works, without this comfort. */ }
}
const local = () => window.localStorage;
const session = () => window.sessionStorage;

/** Whoever has opened the tablet reads the language of their phone; the tablet gets its own back after them, also when the page was reloaded in between. */
export function usePersonLanguage(person: DeskLocale | null): void {
    const { locale } = useLanguage();
    const current = useRef(locale);
    useEffect(() => { current.current = locale; }, [locale]);
    useEffect(() => {
        const own = kept(local, LANGUAGE_KEY);
        if (person) {
            if (!own) keep(local, LANGUAGE_KEY, current.current);
            if (current.current !== person) adoptLocale(person);
        } else if (own) {
            keep(local, LANGUAGE_KEY, null);
            if (isLocale(own) && own !== current.current) adoptLocale(own);
        }
    }, [person]);
}

/** The screen does not go dark while the QR waits for people. A browser that cannot promise it is no reason to say anything. */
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

/** A tablet is never closed, so it takes a new version of the page by itself: while nobody is at it, and once for each version. */
export function useNewVersion(mine: string | null, server: string | null | undefined, free: boolean): void {
    useEffect(() => {
        // An answer without a version comes from a site older than this page.
        const now = server || 'older';
        if (!mine || mine === now || !free || kept(session, BUILD_KEY) === now) return;
        keep(session, BUILD_KEY, now);
        // Without a storage it would come back here forever.
        if (kept(session, BUILD_KEY) === now) window.location.reload();
    }, [mine, server, free]);
}

/** Closes a client's screen that nobody has touched for a minute: the next person must not go on under this name. The seconds left, near the end. */
export function useIdleClose(close: () => void, limit = 60_000, warn = 15_000): number | null {
    const [left, setLeft] = useState<number | null>(null);
    const closing = useRef(close);
    useEffect(() => { closing.current = close; }, [close]);
    useEffect(() => {
        let touched = Date.now();
        const touch = () => { touched = Date.now(); setLeft(null); };
        const tick = () => {
            const rest = limit - (Date.now() - touched);
            if (rest <= 0) return closing.current();
            setLeft(rest <= warn ? Math.ceil(rest / 1000) : null);
        };
        const timer = setInterval(tick, 1000);
        const events = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
        events.forEach((name) => window.addEventListener(name, touch, { passive: true }));
        // By the clock: after a sleep the timers come late.
        document.addEventListener('visibilitychange', tick);
        return () => { clearInterval(timer); events.forEach((name) => window.removeEventListener(name, touch)); document.removeEventListener('visibilitychange', tick); };
    }, [limit, warn]);
    return left;
}
