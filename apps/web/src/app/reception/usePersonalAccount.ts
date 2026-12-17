'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { supabase } from '@/lib/supabaseClient';

/** `unknown`: it could not be read, which is never «nobody is signed in». Null: not read yet. */
type Account = 'none' | 'open' | 'unknown' | null;

/**
 * Whether somebody's own account is open in this browser. Asked at once, on every change of the sign-in (another tab too) and each time the page is
 * looked at again. `onFound` runs whenever the answer is not «nobody».
 */
export function usePersonalAccount(onFound: () => void): { account: Account; check: () => void } {
    const [account, setAccount] = useState<Account>(null);
    const turn = useRef(0);
    const tell = useCallback((next: Exclude<Account, null>) => {
        setAccount(next);
        if (next !== 'none') onFound();
    }, [onFound]);
    const check = useCallback(() => {
        const asked = ++turn.current;
        // An error comes back beside an empty session as well as by a throw.
        supabase.auth.getSession().then(({ data, error }) => data.session ? 'open' as const : error ? 'unknown' as const : 'none' as const, () => 'unknown' as const)
            .then((next) => { if (asked === turn.current) tell(next); });
    }, [tell]);
    useEffect(() => {
        const first = setTimeout(check, 0);
        const { data } = supabase.auth.onAuthStateChange((_event, session) => {
            // Without a session it is read again: the first event is empty after an error too. Later, because the library holds its lock here.
            if (session) { turn.current += 1; tell('open'); } else setTimeout(check, 0);
        });
        const look = () => { if (document.visibilityState === 'visible') check(); };
        document.addEventListener('visibilitychange', look);
        window.addEventListener('focus', look);
        window.addEventListener('pageshow', look);
        return () => {
            clearTimeout(first);
            turn.current += 1;
            data.subscription.unsubscribe();
            document.removeEventListener('visibilitychange', look);
            window.removeEventListener('focus', look);
            window.removeEventListener('pageshow', look);
        };
    }, [check, tell]);
    return { account, check };
}
