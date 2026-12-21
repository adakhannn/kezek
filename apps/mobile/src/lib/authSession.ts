import { supabase } from './supabase';

/** Whether this device holds a session now. */
export async function hasActiveSession(): Promise<boolean> {
    const {
        data: { session },
    } = await supabase.auth.getSession();
    return Boolean(session);
}

/**
 * Waits for the auth event that brings a session, at most `timeoutMs`; false when none came. For a
 * sign-in that finishes elsewhere (the callback link reaches the app's own listener).
 */
export function waitForSession(timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
        let finished = false;
        let unsubscribe: (() => void) | undefined;
        const finish = (found: boolean) => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            unsubscribe?.();
            resolve(found);
        };
        const timer = setTimeout(() => finish(false), timeoutMs);
        const { data } = supabase.auth.onAuthStateChange((_event, session) => {
            if (session) finish(true);
        });
        unsubscribe = () => data?.subscription?.unsubscribe();
        if (finished) unsubscribe();
    });
}
