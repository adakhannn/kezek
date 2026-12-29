import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { sideOfChoice, type AudienceChoice, type ClientAudience } from '@shared-client/audience';

import { readStoredAudience, saveProfileAudience, saveStoredAudience, syncAudienceWithProfile } from '../lib/audienceStorage';
import { supabase } from '../lib/supabase';

export type AudienceContextValue = {
    /** The side the client picked; null: «Всем» or not chosen yet — everything is shown. */
    audience: ClientAudience | null;
    /** Shows, stores and (signed in) saves the side in the profile; null = «Всем» (as the website). */
    choose: (value: ClientAudience | null) => void;
    /** The last choice could not be saved in the profile (it still applies on this device). */
    saveFailed: boolean;
    /** False until the stored side is read. */
    ready: boolean;
};

const noChoice: AudienceContextValue = { audience: null, choose: () => {}, saveFailed: false, ready: true };

const AudienceContext = createContext<AudienceContextValue>(noChoice);

/**
 * «Для кого» (docs/AUDIENCE_SPLIT.md): the client's side, a visibility filter of the catalog, the map,
 * «Рядом», the business page and the booking services; never a booking rule. Stored in SecureStore
 * (kezek_audience) and, signed in, in profiles.audience, «Всем» as `all`. On sign-in (and on start with a
 * session) the profile is read: a profile with a choice wins, an empty one gets this device's choice.
 */
export function AudienceProvider({ children }: { children: ReactNode }) {
    const [audience, setAudience] = useState<ClientAudience | null>(null);
    const [saveFailed, setSaveFailed] = useState(false);
    const [ready, setReady] = useState(false);
    // What was chosen here or came from the profile; null until then.
    const choiceRef = useRef<AudienceChoice | null>(null);
    // Bumped by every choice: a profile read that started before it does not overwrite it.
    const choiceVersionRef = useRef(0);
    const loadedRef = useRef<Promise<void> | null>(null);
    const syncedUsersRef = useRef(new Set<string>());

    const apply = useCallback((choice: AudienceChoice) => {
        choiceRef.current = choice;
        setAudience(sideOfChoice(choice));
    }, []);

    useEffect(() => {
        let mounted = true;
        const version = choiceVersionRef.current;
        loadedRef.current = readStoredAudience().then((stored) => {
            if (mounted && stored && choiceVersionRef.current === version) apply(stored);
        });
        void loadedRef.current.finally(() => {
            if (mounted) setReady(true);
        });
        return () => {
            mounted = false;
        };
    }, [apply]);

    useEffect(() => {
        let mounted = true;
        const { data } = supabase.auth.onAuthStateChange((event, session) => {
            // Another account on this device is merged again on its own sign-in.
            if (event === 'SIGNED_OUT') {
                syncedUsersRef.current.clear();
                return;
            }
            const userId = session?.user?.id;
            if ((event !== 'SIGNED_IN' && event !== 'INITIAL_SESSION') || !userId) return;
            if (syncedUsersRef.current.has(userId)) return;
            syncedUsersRef.current.add(userId);
            // Outside the auth callback: supabase-js must not be re-entered from inside it.
            setTimeout(() => {
                void (loadedRef.current ?? Promise.resolve()).then(async () => {
                    const version = choiceVersionRef.current;
                    const profile = await syncAudienceWithProfile(userId, choiceRef.current);
                    if (!mounted || !profile || choiceVersionRef.current !== version) return;
                    if (profile !== choiceRef.current) {
                        apply(profile);
                        void saveStoredAudience(profile);
                    }
                });
            }, 0);
        });
        return () => {
            mounted = false;
            data?.subscription?.unsubscribe();
        };
    }, [apply]);

    const choose = useCallback((value: ClientAudience | null) => {
        choiceVersionRef.current += 1;
        setSaveFailed(false);
        if (value === sideOfChoice(choiceRef.current)) return;
        const choice = value ?? 'all';
        apply(choice);
        void saveStoredAudience(choice);
        const version = choiceVersionRef.current;
        void saveProfileAudience(choice).then((saved) => {
            if (!saved && choiceVersionRef.current === version) setSaveFailed(true);
        });
    }, [apply]);

    const value = useMemo<AudienceContextValue>(
        () => ({ audience, choose, saveFailed, ready }),
        [audience, choose, saveFailed, ready],
    );

    return <AudienceContext.Provider value={value}>{children}</AudienceContext.Provider>;
}

/** The client's side and the switch. Outside AudienceProvider (unit tests) nothing is chosen. */
export function useAudience(): AudienceContextValue {
    return useContext(AudienceContext);
}
