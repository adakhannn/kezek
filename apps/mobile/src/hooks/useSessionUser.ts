import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { User } from '@supabase/supabase-js';

import { fetchCurrentUser } from '../lib/currentUser';
import { useNavigationSession } from '../navigation/NavigationSessionContext';

export class SessionUserMismatchError extends Error {
    constructor() {
        super('The signed-in account could not be read');
        this.name = 'SessionUserMismatchError';
    }
}

/**
 * The signed-in account for an account screen (cabinet, profile), consistent with the session the
 * app shows. These screens mount the moment RootNavigator sees the sign-in; the shared ['user']
 * read may still hold the answer given before it ("nobody", or a read that raced the sign-in, as
 * the first screen after a Google sign-in did on 2 Dec). When the cached user is not the session's
 * user the read is asked again once for that session (the auth state change), and the screen waits
 * instead of showing a load error; only a read that still disagrees afterwards is an error.
 *
 * Every user of ['user'] reads it with fetchCurrentUser: one queryFn, so a refetch triggered by any
 * screen gives the same answer (no session = null, not an error).
 */
export function useSessionUser(): {
    user: User | null | undefined;
    isLoading: boolean;
    error: Error | null;
    refetch: () => Promise<unknown>;
    isRefetching: boolean;
} {
    const { session } = useNavigationSession();
    const sessionUserId = session?.user?.id ?? null;
    const query = useQuery({ queryKey: ['user'], queryFn: fetchCurrentUser });
    const cachedUserId = query.data?.id ?? null;
    // The read answered for another moment than the session the screen was mounted for.
    const behindSession = !!sessionUserId && query.isFetched && cachedUserId !== sessionUserId;
    const [askedFor, setAskedFor] = useState<string | null>(null);
    const { refetch } = query;

    useEffect(() => {
        if (!behindSession || !sessionUserId || askedFor === sessionUserId) return;
        setAskedFor(sessionUserId);
        void refetch();
    }, [behindSession, sessionUserId, askedFor, refetch]);

    const waiting = behindSession && (askedFor !== sessionUserId || query.isFetching);
    const mismatch = behindSession && !waiting && !query.error;

    return {
        user: behindSession ? undefined : query.data,
        isLoading: query.isLoading || waiting,
        error: waiting ? null : (query.error as Error | null) ?? (mismatch ? new SessionUserMismatchError() : null),
        refetch: () => query.refetch(),
        isRefetching: query.isRefetching,
    };
}
