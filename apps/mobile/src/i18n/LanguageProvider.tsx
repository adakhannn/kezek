import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { AppState } from 'react-native';

import { supabase } from '../lib/supabase';
import { DEFAULT_LOCALE, setRequestLocale, type Locale } from './locale';
import {
    ACCOUNT_LOCALE_STORAGE_KEY,
    LOCALE_STORAGE_KEY,
    readSentLocale,
    readStoredLocale,
    removeStoredLocale,
    saveSentLocale,
    saveStoredLocale,
    SENT_LOCALE_STORAGE_KEY,
} from './localeStorage';
import { readPhoneLocale } from './phoneLocale';
import { readProfileLocale, saveProfileLocale } from './profileLocaleSync';
import { createTranslate, type Translate } from './translate';

export type LanguageContextValue = {
    locale: Locale;
    /** Shows, stores and sends the language; signed in, it is saved in the profile too. */
    setLocale: (locale: Locale) => void;
    t: Translate;
    /** False until the stored language is read; RootNavigator waits for it. */
    ready: boolean;
};

const russianContext: LanguageContextValue = {
    locale: DEFAULT_LOCALE,
    setLocale: () => {},
    t: createTranslate(DEFAULT_LOCALE),
    ready: true,
};

const LanguageContext = createContext<LanguageContextValue>(russianContext);

/**
 * The app language, stored in expo-secure-store. Mounted once in App.tsx, outside ErrorBoundary, so
 * the crash screen speaks it too. The first that exists: the choice made on this device, the language
 * of the account last signed in here, the phone's language, Russian.
 *
 * Only a choice is saved in the profile (at once, or at the next sign-in), so the notifications follow
 * the app. Without one the app shows the profile's language, as the website does. A choice is sent
 * until it arrives and then never again, so it does not undo a later one made elsewhere. It belongs to
 * the person who made it: signing out keeps the language on the screen but ends the choice.
 */
export function LanguageProvider({ children }: { children: ReactNode }) {
    const [locale, setLocaleState] = useState<Locale>(DEFAULT_LOCALE);
    const [ready, setReady] = useState(false);
    const localeRef = useRef<Locale>(DEFAULT_LOCALE);
    // A setLocale call: made before the stored value arrives, it wins over that value.
    const chosenRef = useRef(false);
    // The device has an explicit choice: a stored language or a setLocale call.
    const explicitRef = useRef(false);
    // `${userId}:${locale}` of the choice a profile has (or is getting now); null when not sent yet.
    const sentRef = useRef<string | null>(null);
    // The user whose profile language was asked for last.
    const askedRef = useRef<string | null>(null);
    // The user whose profile could not be read: asked again when the app returns to the foreground.
    const retryRef = useRef<string | null>(null);
    const loadedRef = useRef<Promise<void> | null>(null);

    const apply = useCallback((next: Locale) => {
        localeRef.current = next;
        setRequestLocale(next);
        setLocaleState(next);
    }, []);

    // Declared before the auth effect below, so loadedRef is set when that effect runs.
    useEffect(() => {
        let mounted = true;
        loadedRef.current = readStoredLocale().then(async (stored) => {
            if (stored === null) {
                const next = (await readStoredLocale(ACCOUNT_LOCALE_STORAGE_KEY)) ?? readPhoneLocale();
                if (next !== null && mounted && !chosenRef.current) apply(next);
                return;
            }
            const sent = await readSentLocale();
            // A record of another language is left from an earlier choice: this one was not sent.
            if (!chosenRef.current && sent?.endsWith(`:${stored}`)) sentRef.current = sent;
            explicitRef.current = true;
            if (mounted && !chosenRef.current) apply(stored);
        });
        void loadedRef.current.finally(() => {
            if (mounted) setReady(true);
        });
        return () => {
            mounted = false;
        };
    }, [apply]);

    /** Sends the choice and remembers it once a profile has it, unless another one was made meanwhile. */
    const sendChoice = useCallback(async (next: Locale) => {
        const userId = await saveProfileLocale(next);
        if (!explicitRef.current || localeRef.current !== next) return;
        const pair = userId ? `${userId}:${next}` : null;
        sentRef.current = pair;
        if (pair) await saveSentLocale(pair);
    }, []);

    /** The language stays on the screen and for the next start, but is nobody's choice any more. */
    const endChoice = useCallback(async () => {
        if (!explicitRef.current) return;
        explicitRef.current = false;
        sentRef.current = null;
        await saveStoredLocale(localeRef.current, ACCOUNT_LOCALE_STORAGE_KEY);
        // Picked again meanwhile: the new choice keeps its key.
        if (explicitRef.current) return;
        await removeStoredLocale(LOCALE_STORAGE_KEY);
        await removeStoredLocale(SENT_LOCALE_STORAGE_KEY);
    }, []);

    const showProfileLocale = useCallback(async (userId: string) => {
        // SIGNED_IN also comes on each start and may repeat: one read per sign-in is enough.
        if (askedRef.current === userId) return;
        askedRef.current = userId;
        retryRef.current = null;
        const saved = await readProfileLocale(userId);
        // A choice or another account meanwhile wins over it.
        if (explicitRef.current || askedRef.current !== userId) return;
        if (saved === undefined) {
            askedRef.current = null;
            retryRef.current = userId;
            return;
        }
        if (saved === null) return;
        apply(saved);
        void saveStoredLocale(saved, ACCOUNT_LOCALE_STORAGE_KEY);
    }, [apply]);

    const syncSignedIn = useCallback(async (userId: string) => {
        if (explicitRef.current) {
            const sent = sentRef.current;
            if (sent === null) {
                // Marked before the answer: a repeated SIGNED_IN does not send it twice.
                sentRef.current = `${userId}:${localeRef.current}`;
                await sendChoice(localeRef.current);
                return;
            }
            if (sent.startsWith(`${userId}:`)) return;
            // Another person's choice: their session ended without a SIGNED_OUT event.
            void endChoice();
        }
        await showProfileLocale(userId);
    }, [endChoice, sendChoice, showProfileLocale]);

    useEffect(() => {
        const { data } = supabase.auth.onAuthStateChange((event, session) => {
            const userId = session?.user?.id;
            if (event !== 'SIGNED_OUT' && (event !== 'SIGNED_IN' || !userId)) return;
            // Outside the auth callback: supabase-js must not be re-entered from inside it.
            setTimeout(() => {
                void loadedRef.current?.then(() => {
                    if (event === 'SIGNED_IN' && userId) return syncSignedIn(userId);
                    askedRef.current = null;
                    retryRef.current = null;
                    return endChoice();
                });
            }, 0);
        });
        return () => data?.subscription?.unsubscribe();
    }, [endChoice, syncSignedIn]);

    useEffect(() => {
        const subscription = AppState.addEventListener('change', (state) => {
            if (state === 'active' && retryRef.current && !explicitRef.current) void showProfileLocale(retryRef.current);
        });
        return () => subscription?.remove();
    }, [showProfileLocale]);

    const setLocale = useCallback((next: Locale) => {
        chosenRef.current = true;
        // Already the device's explicit choice: nothing to store or send.
        if (next === localeRef.current && explicitRef.current) return;
        explicitRef.current = true;
        // Signed in, the profile gets `next` now; signed out, at the next sign-in.
        sentRef.current = null;
        apply(next);
        void saveStoredLocale(next);
        void removeStoredLocale(SENT_LOCALE_STORAGE_KEY);
        void sendChoice(next);
    }, [apply, sendChoice]);

    const value = useMemo<LanguageContextValue>(
        () => ({ locale, setLocale, t: createTranslate(locale), ready }),
        [locale, setLocale, ready],
    );

    return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

/** The app language and t(). Outside LanguageProvider (unit tests) it is Russian. */
export function useLanguage(): LanguageContextValue {
    return useContext(LanguageContext);
}
