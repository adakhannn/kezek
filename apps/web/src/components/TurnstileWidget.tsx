'use client';

/**
 * Cloudflare Turnstile widget (security package 2), explicit rendering without an npm dependency.
 * Renders nothing when NEXT_PUBLIC_TURNSTILE_SITE_KEY is empty. The script is loaded once per page;
 * every change of `resetKey` resets the widget (a spent token after a failed submit).
 */
import { useEffect, useRef } from 'react';

export const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/** Public site key, inlined at build time. Empty: no widget, no token. */
export function getTurnstileSiteKey(): string {
    return process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? '';
}

type TurnstileRenderOptions = {
    sitekey: string;
    action?: string;
    language?: string;
    appearance?: 'always' | 'execute' | 'interaction-only';
    callback?: (token: string) => void;
    'expired-callback'?: () => void;
    'error-callback'?: () => void;
    'timeout-callback'?: () => void;
};

export type TurnstileApi = {
    render: (container: HTMLElement, options: TurnstileRenderOptions) => string | undefined;
    reset: (widgetId?: string) => void;
    remove: (widgetId?: string) => void;
};

declare global {
    interface Window {
        turnstile?: TurnstileApi;
    }
}

let scriptPromise: Promise<TurnstileApi> | null = null;

/** Loads api.js once; a failed load can be retried by a later mount. */
export function loadTurnstileScript(): Promise<TurnstileApi> {
    if (typeof window === 'undefined') return Promise.reject(new Error('Turnstile needs a browser'));
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (scriptPromise) return scriptPromise;
    scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = TURNSTILE_SCRIPT_URL;
        script.async = true;
        script.defer = true;
        script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile API is missing')));
        script.onerror = () => reject(new Error('Turnstile script failed to load'));
        document.head.appendChild(script);
    }).catch((error: unknown) => {
        scriptPromise = null;
        throw error;
    });
    return scriptPromise;
}

/** Test hook: forget the loaded script between tests. */
export function __resetTurnstileScriptForTests() {
    scriptPromise = null;
}

type TurnstileWidgetProps = {
    action: string;
    /** ru / ky / en: the page language. Turnstile has no Kyrgyz; it falls back to Russian. */
    locale: string;
    onToken: (token: string | null) => void;
    /** Changing it resets the widget and clears the token. */
    resetKey?: number;
    siteKey?: string;
    className?: string;
};

function turnstileLanguage(locale: string): string {
    return locale === 'en' ? 'en' : 'ru';
}

export function TurnstileWidget({ action, locale, onToken, resetKey = 0, siteKey = getTurnstileSiteKey(), className }: TurnstileWidgetProps) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const widgetIdRef = useRef<string | undefined>(undefined);
    const onTokenRef = useRef(onToken);
    useEffect(() => {
        onTokenRef.current = onToken;
    }, [onToken]);

    useEffect(() => {
        if (!siteKey) return undefined;
        let cancelled = false;
        void loadTurnstileScript().then((api) => {
            if (cancelled || !containerRef.current) return;
            widgetIdRef.current = api.render(containerRef.current, {
                sitekey: siteKey,
                action,
                language: turnstileLanguage(locale),
                callback: (token) => onTokenRef.current(token),
                'expired-callback': () => onTokenRef.current(null),
                'error-callback': () => onTokenRef.current(null),
                'timeout-callback': () => onTokenRef.current(null),
            });
        }).catch(() => {
            // The submit stays disabled without a token; the hint tells the visitor what to do.
            if (!cancelled) onTokenRef.current(null);
        });
        return () => {
            cancelled = true;
            if (widgetIdRef.current !== undefined) window.turnstile?.remove(widgetIdRef.current);
            widgetIdRef.current = undefined;
        };
    }, [siteKey, action, locale]);

    useEffect(() => {
        if (resetKey === 0 || widgetIdRef.current === undefined) return;
        onTokenRef.current(null);
        window.turnstile?.reset(widgetIdRef.current);
    }, [resetKey]);

    if (!siteKey) return null;
    return <div ref={containerRef} className={className} data-testid="turnstile-widget" />;
}
