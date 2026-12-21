import type { User } from '@supabase/supabase-js';

import { TimeoutError } from './fetchWithTimeout';
import { queryClient } from './queryClient';
import { supabase } from './supabase';

/** A stuck account read (a held auth lock, a dead connection) becomes an error with a retry. */
export const CURRENT_USER_TIMEOUT_MS = 10000;

export const CURRENT_USER_QUERY_KEY = ['user'] as const;

/** Grows with every change of the account: a read that began before it answers for the past. */
let accountVersion = 0;
let signedInUser: User | null = null;

/**
 * Puts the account of the session into the shared ['user'] query: the one place that says who is signed
 * in (audit M9). useRootNavigationSession calls it for every auth event, so the screens see a sign-in, a
 * sign-out or another account at once and nobody polls for it. The same account is left as it is (its
 * stored copy may be older than what getUser() answered) unless the event brought a `fresh` one.
 * It only writes the cache: safe inside onAuthStateChange, where supabase-js must not be called.
 */
export function setCurrentUser(user: User | null, { fresh = false }: { fresh?: boolean } = {}): void {
    const cached = queryClient.getQueryData<User | null>(CURRENT_USER_QUERY_KEY);
    if (cached !== undefined && (cached?.id ?? null) === (user?.id ?? null) && !(fresh && user)) return;
    accountVersion += 1;
    signedInUser = user;
    queryClient.setQueryData(CURRENT_USER_QUERY_KEY, user);
}

function withTimeout<T>(operation: PromiseLike<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new TimeoutError('Current user request timed out')), CURRENT_USER_TIMEOUT_MS);
    });
    return Promise.race([Promise.resolve(operation), timeout]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

/**
 * Supabase answers getUser() without a session with an AuthSessionMissingError. The app is usable
 * signed out (browsing, the business page, the booking flow), so for the shared ['user'] query
 * "nobody is signed in" is a null user, not an error to retry or show.
 */
export function isSessionMissingError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const { name, message } = error as { name?: unknown; message?: unknown };
    return name === 'AuthSessionMissingError' || (typeof message === 'string' && /auth session missing/i.test(message));
}

/**
 * The signed-in user, or null when nobody is signed in. Other auth errors and a read that does not
 * answer in time are thrown. The one queryFn of the shared ['user'] query. When the account changed
 * while the read was on its way, the answer (or the failure) is the previous one's: the new account wins.
 */
export async function fetchCurrentUser(): Promise<User | null> {
    const version = accountVersion;
    try {
        const user = await readCurrentUser();
        return version === accountVersion ? user : signedInUser;
    } catch (error) {
        if (version !== accountVersion) return signedInUser;
        throw error;
    }
}

async function readCurrentUser(): Promise<User | null> {
    const {
        data: { user },
        error,
    } = await withTimeout(supabase.auth.getUser());

    if (error) {
        if (isSessionMissingError(error)) return null;
        throw error;
    }

    return user ?? null;
}

/**
 * How the account is named on its own screens: the profile name (what the person entered), else
 * the name from the sign-in provider (Google full_name / name), else the e-mail or phone.
 */
export function accountDisplayName(profileName: string | null | undefined, user: Pick<User, 'email' | 'phone' | 'user_metadata'>): string | null {
    const metadata = (user.user_metadata ?? {}) as { full_name?: unknown; name?: unknown };
    const candidates = [profileName, metadata.full_name, metadata.name, user.email, user.phone];
    for (const value of candidates) {
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return null;
}
