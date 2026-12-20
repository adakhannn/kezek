import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { AppState } from 'react-native';

import { queryClient } from '../lib/queryClient';
import { supabase } from '../lib/supabase';
import { DEFAULT_LOCALE, setRequestLocale, type Locale } from './locale';
import {
    readAccountLocale,
    readStoredChoice,
    removeStoredChoice,
    saveAccountLocale,
    saveStoredChoice,
    type LocaleChoice,
} from './localeStorage';
import { readPhoneLocale } from './phoneLocale';
import { fillProfileLocale, readProfileLocale, saveProfileLocale } from './profileLocaleSync';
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
 * A choice is saved in the profile (at once, or at the next sign-in), so the notifications follow the
 * app. It is sent until it arrives and then never again, so it does not undo a later one made
 * elsewhere. It belongs to the person who made it: signing out keeps the language on the screen but
 * ends the choice. Without a choice the app shows the profile's language, as the website does; a
 * profile without one gets the phone's language, never a language left by another account or Russian
 * shown for want of a better one.
 */
export function LanguageProvider({ children }: { children: ReactNode }) {
    const [locale, setLocaleState] = useState<Locale>(DEFAULT_LOCALE);
    const [ready, setReady] = useState(false);
    const localeRef = useRef<Locale>(DEFAULT_LOCALE);
    // A setLocale call: made before the stored value arrives, it wins over that value.
    const chosenRef = useRef(false);
    // The choice this device has, or null. Each pick, claim and delivery is a new object.
    const choiceRef = useRef<LocaleChoice | null>(null);
    // Where the language on the screen came from.
    const originRef = useRef<'choice' | 'account' | 'phone' | 'default'>('default');
    // The choice being sent now: a repeated SIGNED_IN does not send it twice.
    const sendingRef = useRef<LocaleChoice | null>(null);
    // The signed-in user, from the auth events.
    const userRef = useRef<string | null>(null);
    // The user whose profile language was asked for last.
    const askedRef = useRef<string | null>(null);
    // The user whose profile could not be read: asked again when the app returns to the foreground.
    const retryRef = useRef<string | null>(null);
    const loadedRef = useRef<Promise<void> | null>(null);

    const apply = useCallback((next: Locale, origin: 'choice' | 'account' | 'phone') => {
        localeRef.current = next;
        originRef.current = origin;
        setRequestLocale(next);
        setLocaleState(next);
    }, []);

    // Declared before the auth effect below, so loadedRef is set when that effect runs.
    useEffect(() => {
        let mounted = true;
        loadedRef.current = (async () => {
            const stored = await readStoredChoice();
            const account = stored ? null : await readAccountLocale();
            if (!mounted || chosenRef.current) return;
            if (stored) {
                choiceRef.current = stored;
                apply(stored.locale, 'choice');
                return;
            }
            if (account) {
                apply(account, 'account');
                return;
            }
            const phone = readPhoneLocale();
            if (phone) apply(phone, 'phone');
        })();
        void loadedRef.current.finally(() => {
            if (mounted) setReady(true);
        });
        return () => {
            mounted = false;
        };
    }, [apply]);

    const setChoice = useCallback((choice: LocaleChoice) => {
        choiceRef.current = choice;
        return saveStoredChoice(choice);
    }, []);

    /** Sends the choice and marks it once the profile has it, unless another one was made meanwhile. */
    const sendChoice = useCallback(async () => {
        const choice = choiceRef.current;
        if (!choice || choice.sent || sendingRef.current === choice) return;
        sendingRef.current = choice;
        const userId = await saveProfileLocale(choice.locale, choice.owner);
        if (sendingRef.current === choice) sendingRef.current = null;
        if (userId && choiceRef.current === choice) await setChoice({ ...choice, owner: userId, sent: true });
    }, [setChoice]);

    /** The language stays on the screen and for the next start, but is nobody's choice any more. */
    const endChoice = useCallback(async () => {
        if (!choiceRef.current) return;
        choiceRef.current = null;
        originRef.current = 'account';
        await saveAccountLocale(localeRef.current);
        // Picked again meanwhile: the new choice is stored under the same key.
        if (!choiceRef.current) await removeStoredChoice();
    }, []);

    const showProfileLocale = useCallback(async (userId: string) => {
        // SIGNED_IN also comes on each start and may repeat: one read per sign-in is enough.
        if (askedRef.current === userId) return;
        askedRef.current = userId;
        retryRef.current = null;
        // A choice or another account meanwhile wins over what comes back.
        const stale = () => choiceRef.current !== null || askedRef.current !== userId;
        const retryLater = () => {
            askedRef.current = null;
            retryRef.current = userId;
        };

        let saved = await readProfileLocale(userId);
        if (stale()) return;
        if (saved === undefined) return retryLater();
        if (saved === null) {
            if (originRef.current !== 'phone') return;
            saved = await fillProfileLocale(localeRef.current, userId);
            if (stale()) return;
            if (saved === null) return retryLater();
        }
        apply(saved, 'account');
        void saveAccountLocale(saved);
    }, [apply]);

    const syncSignedIn = useCallback(async (userId: string) => {
        const choice = choiceRef.current;
        if (choice && (choice.owner === null || choice.owner === userId)) {
            // Claimed before it is sent: whoever signs in next does not get it.
            if (choice.owner === null) void setChoice({ ...choice, owner: userId });
            await sendChoice();
            return;
        }
        // Another person's choice: their session ended without a SIGNED_OUT event.
        if (choice) void endChoice();
        await showProfileLocale(userId);
    }, [endChoice, sendChoice, setChoice, showProfileLocale]);

    useEffect(() => {
        const { data } = supabase.auth.onAuthStateChange((event, session) => {
            const userId = session?.user?.id;
            userRef.current = userId ?? null;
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
            if (state !== 'active') return;
            // What did not get through: the choice of the signed-in user, or the read of their profile.
            if (choiceRef.current?.owner && choiceRef.current.owner === userRef.current) void sendChoice();
            else if (!choiceRef.current && retryRef.current) void showProfileLocale(retryRef.current);
        });
        return () => subscription?.remove();
    }, [sendChoice, showProfileLocale]);

    const setLocale = useCallback((next: Locale) => {
        chosenRef.current = true;
        // Already the device's explicit choice: nothing to store or send.
        if (next === choiceRef.current?.locale) return;
        apply(next, 'choice');
        void setChoice({ locale: next, owner: userRef.current, sent: false });
        // Signed in, the profile gets it now; signed out, at the next sign-in.
        void sendChoice();
    }, [apply, sendChoice, setChoice]);

    // Server texts (service names, messages, reports) come in the request language: after a switch
    // every query reads again instead of showing the old language for up to five minutes (M13).
    const shownLocaleRef = useRef<Locale>(DEFAULT_LOCALE);
    useEffect(() => {
        if (shownLocaleRef.current === locale) return;
        shownLocaleRef.current = locale;
        void queryClient.invalidateQueries();
    }, [locale]);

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
