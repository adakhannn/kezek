'use client';

import type { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { useCallback } from 'react';

import { logWarn } from '@/lib/log';
import { decideSignInRedirect, type CurrentBusinessState, type SignInRedirectDeps } from '@/lib/signInRedirectLogic';
import { supabase } from '@/lib/supabaseClient';
import { readViewerAccount } from '@/lib/viewerAccount';

type UseSignInRedirectDecisionOptions = {
    router: AppRouterInstance;
};

const deps: SignInRedirectDeps = {
    fetchAccount: (userId) => readViewerAccount(supabase, userId),
    async fetchCurrentBusinessState() {
        const res = await fetch('/api/me/current-business', {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' },
        });
        if (!res.ok) return null;
        const json = (await res.json()) as { ok: boolean; data?: CurrentBusinessState };
        return json.ok && json.data ? json.data : null;
    },
    async setCurrentBusiness(bizId) {
        await fetch('/api/me/current-business', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bizId }),
        });
    },
    warn: (message, details) => logWarn('SignIn', message, details),
};

const decideRedirect = (fallback: string, userId: string) => decideSignInRedirect(deps, fallback, userId);

export function useSignInRedirectDecision({
    router,
}: UseSignInRedirectDecisionOptions) {
    const decideAndGo = useCallback(
        async (fallback: string, userId: string) => {
            router.replace(await decideRedirect(fallback, userId));
            // The cached server layout may still reflect a failed auth lookup.
            router.refresh();
        },
        [router],
    );

    return {
        decideAndGo,
        decideRedirect,
    };
}
