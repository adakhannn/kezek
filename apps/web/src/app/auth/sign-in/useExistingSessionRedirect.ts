'use client';

import { useEffect } from 'react';

import { logWarn } from '@/lib/log';
import { supabase } from '@/lib/supabaseClient';

type UseExistingSessionRedirectOptions = {
    redirectParam: string;
    decideAndGo: (fallback: string, userId: string) => Promise<void>;
    /** «Войти под другим аккаунтом» (?switch=1): the account signed in now stays here, only another one is let through. */
    switchAccount?: boolean;
};

export function useExistingSessionRedirect({
    redirectParam,
    decideAndGo,
    switchAccount = false,
}: UseExistingSessionRedirectOptions) {
    useEffect(() => {
        let active = true;
        let redirectStarted = false;
        // undefined = not known yet; while switching, the first user seen is the one to leave.
        let presentUserId: string | null | undefined;
        const onUser = (userId: string | null) => {
            if (switchAccount && presentUserId === undefined) {
                presentUserId = userId;
                return;
            }
            if (userId && !(switchAccount && userId === presentUserId)) redirectOnce(userId);
        };
        const redirectOnce = (userId: string) => {
            if (!active || redirectStarted) return;
            // The initial lookup and auth notification can describe the same
            // session. Do not restart its pending navigation/refresh pair.
            redirectStarted = true;
            void decideAndGo(redirectParam, userId).catch(() => {
                redirectStarted = false;
                logWarn('SignIn', 'existing-session redirect failed');
            });
        };
        // Only getUser() answers for the session that this browser has kept: «Выйти» on another device ends it here too, and INITIAL_SESSION
        // just repeats the cookie. Who followed it was sent away from the form they had come to sign in with.
        supabase.auth.getUser().then(({ data }) => {
            onUser(data.user?.id ?? null);
        });
        const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
            if (event !== 'INITIAL_SESSION') onUser(session?.user?.id ?? null);
        });
        return () => {
            active = false;
            sub.subscription.unsubscribe();
        };
    }, [decideAndGo, redirectParam, switchAccount]);
}
