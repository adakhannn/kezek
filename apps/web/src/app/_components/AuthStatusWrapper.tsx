'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { adoptLocale } from './i18n/LanguageProvider';

import { hasSessionCookie, makeSessionLast, onAuthChange } from '@/lib/browserSession';
import { getLocaleFromCookie } from '@/lib/cookies';
import { isLocale, syncPreferredLocaleForUser, type Locale } from '@/lib/preferredLocaleSync';

/** The language saved in the caller's profile; null when none, undefined when it cannot be read. */
async function readProfileLocale(userId: string): Promise<Locale | null | undefined> {
    // Outside the auth callback: supabase-js must not be re-entered from inside it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { supabase } = await import('@/lib/supabaseClient');
    const { data, error } = await supabase.from('profiles').select('preferred_locale').eq('id', userId)
        .maybeSingle<{ preferred_locale: string | null }>();
    if (error || !data) return undefined;
    return isLocale(data.preferred_locale) ? data.preferred_locale : null;
}

/** A sign-in refreshes the page after the account's language is known, but waits no longer than this. */
const LOCALE_WAIT_MS = 2_000;

/**
 * Keeps Server Components in sync with meaningful authentication changes.
 * Supabase emits INITIAL_SESSION immediately after subscription; that event is
 * the baseline and must not trigger a refresh, otherwise every RSC remount
 * starts another refresh cycle. The listener starts after the page (lib/browserSession.ts): a person who signed in
 * before that arrives with INITIAL_SESSION on a page opened without a session, and that is a change.
 */
export function AuthStatusUpdater() {
    const router = useRouter();

    useEffect(() => {
        let mounted = true;
        const openedSignedIn = hasSessionCookie();
        let initialized = false;
        let lastUserId: string | null = null;
        let refreshTimer: ReturnType<typeof setTimeout> | null = null;

        const queueRefresh = (delayMs = 150) => {
            if (refreshTimer) clearTimeout(refreshTimer);
            refreshTimer = setTimeout(() => {
                refreshTimer = null;
                if (mounted) router.refresh();
            }, delayMs);
        };

        // Notifications and the site speak one language to a signed-in user (FE-10).
        const syncLocale = (userId: string | null) =>
            syncPreferredLocaleForUser(userId, getLocaleFromCookie(), {
                readSaved: readProfileLocale,
                adopt: (locale) => {
                    if (!mounted) return;
                    adoptLocale(locale);
                    queueRefresh();
                },
            });

        const unsubscribe = onAuthChange((event, session) => {
            if (!mounted) return;

            const currentUserId = session?.user?.id ?? null;

            if (event === 'INITIAL_SESSION' || !initialized) {
                initialized = true;
                lastUserId = currentUserId;
                if (currentUserId && !openedSignedIn) {
                    void makeSessionLast();
                    queueRefresh();
                }
                void syncLocale(currentUserId);
                return;
            }

            if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
                if (lastUserId !== currentUserId) {
                    lastUserId = currentUserId;
                    if (currentUserId) void makeSessionLast();
                    // One refresh for both: it waits for the account's language, and an adopted one restarts the timer.
                    queueRefresh(LOCALE_WAIT_MS);
                    void syncLocale(currentUserId).finally(() => {
                        if (mounted && refreshTimer) queueRefresh();
                    });
                }
                return;
            }

            if (event === 'TOKEN_REFRESHED') void makeSessionLast();

            if (event === 'USER_UPDATED') {
                lastUserId = currentUserId;
                queueRefresh();
            }
        });

        return () => {
            mounted = false;
            if (refreshTimer) clearTimeout(refreshTimer);
            unsubscribe();
        };
    }, [router]);

    return null;
}
