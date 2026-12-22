import { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus, Linking } from 'react-native';
import type { Session } from '@supabase/supabase-js';

import { clearLocalStateOnSessionEnd } from '../lib/accountLocalState';
import { endSuspendedSession } from '../lib/accountSuspended';
import { setCurrentUser } from '../lib/currentUser';
import { isAccountSuspendedError } from '../lib/errors';
import { syncPushRegistration } from '../lib/pushNotifications';
import { getMobileApiUrl } from '../lib/apiUrl';
import { fetchWithTimeout } from '../lib/fetchWithTimeout';
import { supabase } from '../lib/supabase';
import { logDebug, logError, logWarn, maskUrl } from '../lib/log';
import { forgetYandexSignIn, isYandexReturnUrl, readYandexVerifier, reportYandexRefusal, takeYandexRefusal, yandexReturnParam } from '../lib/yandexSignIn';

const AUTH_CALLBACK_DEDUP_TTL_MS = 2 * 60 * 1000;
export { getMobileApiUrl };

const processedAuthCallbacks = new Map<string, number>();
/**
 * A cold start delivers the same callback URL through Linking.getInitialURL() and the 'url' event,
 * and a sign-in screen may pass it too. The PKCE code can be exchanged only once: a second
 * concurrent exchange got flow_state_not_found (KEZEK-MOBILE-4). Concurrent callers share one exchange.
 */
const inFlightAuthCallbacks = new Map<string, Promise<boolean>>();

/** Resolves when the callback links being exchanged now are done, whoever received them. */
export async function settleAuthCallbacks(): Promise<void> {
    await Promise.allSettled([...inFlightAuthCallbacks.values()]);
}

function getAuthErrorCode(error: unknown): string | undefined {
    const code = (error as { code?: unknown } | null)?.code;
    return typeof code === 'string' ? code : undefined;
}

async function hasStoredSession(): Promise<boolean> {
    try {
        const { data } = await supabase.auth.getSession();
        return !!data?.session;
    } catch {
        return false;
    }
}

function markAuthCallbackProcessed(url: string) {
    const now = Date.now();

    for (const [processedUrl, processedAt] of processedAuthCallbacks.entries()) {
        if (now - processedAt > AUTH_CALLBACK_DEDUP_TTL_MS) {
            processedAuthCallbacks.delete(processedUrl);
        }
    }

    processedAuthCallbacks.set(url, now);
}

function isAuthCallbackAlreadyProcessed(url: string) {
    const processedAt = processedAuthCallbacks.get(url);
    if (!processedAt) {
        return false;
    }

    if (Date.now() - processedAt > AUTH_CALLBACK_DEDUP_TTL_MS) {
        processedAuthCallbacks.delete(url);
        return false;
    }

    return true;
}

export function isAuthCallbackUrl(url: string) {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'kezek:' && parsed.hostname === 'auth' && parsed.pathname === '/callback';
    } catch { return false; }
}

async function setSessionFromTokens(accessToken: string, refreshToken: string) {
    const { error } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
    });

    if (error) {
        throw error;
    }
}

export async function exchangeViaMobileApi(exchangeCode: string, apiUrl: string, codeVerifier: string) {
    if (!/^[a-f0-9]{64}$/.test(codeVerifier)) throw new Error('Missing initiating sign-in proof');
    const response = await fetchWithTimeout(
        apiUrl + '/api/auth/mobile-exchange',
        { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: exchangeCode, codeVerifier }) },
    );

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Mobile exchange failed: ${response.status} ${errorText}`);
    }

    const payload = await response.json();
    const tokenData =
        payload && typeof payload === 'object' && 'data' in payload
            ? (payload.data as { accessToken?: string; refreshToken?: string })
            : (payload as { accessToken?: string; refreshToken?: string });

    const { accessToken, refreshToken } = tokenData;
    if (!accessToken || !refreshToken) {
        throw new Error('Mobile exchange response missing tokens');
    }

    await setSessionFromTokens(accessToken, refreshToken);
}

/**
 * The way back from the Yandex sign-in: the code is worth something only with the secret this device kept
 * when it began (a link made by somebody else finds none, or another one).
 */
async function processYandexReturnUrl(url: string, apiUrl: string): Promise<boolean> {
    const code = yandexReturnParam(url, 'code');
    try {
        const codeVerifier = await readYandexVerifier();
        // No attempt of this device: a link made by somebody else says nothing on the screen either.
        if (!codeVerifier) return false;
        if (!code) {
            const error = yandexReturnParam(url, 'error');
            if (error) reportYandexRefusal(error);
            return false;
        }
        await exchangeViaMobileApi(code, apiUrl, codeVerifier);
        await forgetYandexSignIn().catch(() => undefined);
        takeYandexRefusal();
        markAuthCallbackProcessed(url);
        return true;
    } catch (error) {
        if (isAccountSuspendedError(error)) await endSuspendedSession('RootNavigatorSession', error);
        else {
            logError('RootNavigatorSession', 'Failed to finish the Yandex sign-in', error);
            reportYandexRefusal('failed');
        }
        return false;
    }
}

export async function handleDeepLinkAuth(url: string, apiUrl: string = getMobileApiUrl()): Promise<boolean> {
    const isYandex = !!url && isYandexReturnUrl(url);
    if (!url || (!isYandex && !isAuthCallbackUrl(url))) {
        return false;
    }

    if (isAuthCallbackAlreadyProcessed(url)) {
        logDebug('RootNavigatorSession', 'Skipping already processed auth callback URL', {
            url: maskUrl(url),
        });
        return true;
    }

    const inFlight = inFlightAuthCallbacks.get(url);
    if (inFlight) {
        logDebug('RootNavigatorSession', 'Joining the auth callback exchange already in progress', {
            url: maskUrl(url),
        });
        return inFlight;
    }

    const exchange = (isYandex ? processYandexReturnUrl(url, apiUrl) : processAuthCallbackUrl(url)).finally(() => {
        inFlightAuthCallbacks.delete(url);
    });
    inFlightAuthCallbacks.set(url, exchange);
    return exchange;
}

async function processAuthCallbackUrl(url: string): Promise<boolean> {
    logDebug('RootNavigatorSession', 'Handling auth callback URL', { url: maskUrl(url) });

    try {
        const urlObject = new URL(url);
        const queryParams = new URLSearchParams(urlObject.search);
        // Only an authorization code bound to the SDK's local PKCE verifier.
        // Never accept raw tokens or an unbound mobile exchange link.
        if (urlObject.hash || queryParams.has('access_token') || queryParams.has('refresh_token') || queryParams.has('exchange_code')) return false;
        const code = queryParams.get('code');

        if (code) {
            const { error } = await supabase.auth.exchangeCodeForSession(code);

            if (error) {
                throw error;
            }

            markAuthCallbackProcessed(url);
            return true;
        }

        logWarn('RootNavigatorSession', 'No auth payload found in callback URL', {
            url: maskUrl(url),
        });
        return false;
    } catch (error) {
        if (isAccountSuspendedError(error)) {
            await endSuspendedSession('RootNavigatorSession', error);
            return false;
        }
        if (getAuthErrorCode(error) === 'flow_state_not_found') {
            // The code was already used. With a session on the device that was this sign-in (an
            // exchange outside this process, e.g. a reload); without one the link expired or was replayed.
            if (await hasStoredSession()) {
                logDebug('RootNavigatorSession', 'Auth callback code already exchanged; session present', {
                    url: maskUrl(url),
                });
                markAuthCallbackProcessed(url);
                return true;
            }
            logWarn('RootNavigatorSession', 'Auth callback link expired or already used', {
                url: maskUrl(url),
            });
            return false;
        }
        logError('RootNavigatorSession', 'Failed to process auth callback URL', error);
        return false;
    }
}

export function useRootNavigationSession() {
    const [session, setSession] = useState<Session | null>(null);
    const [loading, setLoading] = useState(true);
    const sessionRef = useRef<Session | null>(null);

    const updateSession = (nextSession: Session | null, fresh = false) => {
        const previousUserId = sessionRef.current?.user?.id;
        const nextUserId = nextSession?.user?.id;
        const nextUser = nextSession?.user ?? null;
        sessionRef.current = nextSession;
        // Told before the clean-up below: the screens on display still read the query it removes.
        setCurrentUser(nextUser, { fresh });
        // The session ended or another account took its place, by any route — not only the
        // sign-out button (R25-05). Cleared before the next account's screens render.
        let cleared: Promise<void> = Promise.resolve();
        if (previousUserId && previousUserId !== nextUserId) {
            cleared = clearLocalStateOnSessionEnd(previousUserId).catch((error: unknown) => {
                logWarn('RootNavigatorSession', 'Failed to clear the previous account state', error);
            });
            // The clean-up emptied the cache: whoever reads it next finds the new account.
            setCurrentUser(nextUser);
        }
        // A signed-in account on this install (start, sign-in, another account): its push token is
        // registered without a permission prompt, after the previous account's record is gone.
        if (nextUserId && nextUserId !== previousUserId) {
            void cleared.then(() => syncPushRegistration(nextUserId));
        }
        setSession(nextSession);
    };

    useEffect(() => {
        let isMounted = true;
        const apiUrl = getMobileApiUrl();

        const syncSession = async (reason: string) => {
            const {
                data: { session: currentSession },
                error,
            } = await supabase.auth.getSession();

            if (error) {
                if (isAccountSuspendedError(error)) {
                    // Blocked account (KEZEK-MOBILE-2): no retry, sign out here, tell the user.
                    await endSuspendedSession('RootNavigatorSession', error);
                    if (isMounted) {
                        updateSession(null);
                    }
                    return null;
                }
                throw error;
            }

            logDebug('RootNavigatorSession', 'Synced session', {
                reason,
                hasSession: !!currentSession,
            });

            if (isMounted) {
                updateSession(currentSession);
            }

            return currentSession;
        };

        const handleIncomingUrl = async (url: string | null) => {
            if (!url) {
                return;
            }

            const handled = await handleDeepLinkAuth(url, apiUrl);

            if (handled && isMounted) {
                await syncSession('deep-link');
            }
        };

        const handleAppStateChange = async (nextAppState: AppStateStatus) => {
            if (nextAppState !== 'active') {
                return;
            }

            try {
                await syncSession('app-active');
            } catch (error) {
                logError('RootNavigatorSession', 'App resume session sync failed', error);
            }
        };

        const bootstrap = async () => {
            try {
                await syncSession('bootstrap');

                const initialUrl = await Linking.getInitialURL();
                await handleIncomingUrl(initialUrl);
            } catch (error) {
                logError('RootNavigatorSession', 'Bootstrap failed', error);
            } finally {
                if (isMounted) {
                    setLoading(false);
                }
            }
        };

        void bootstrap();

        const {
            data: { subscription: authSubscription },
        } = supabase.auth.onAuthStateChange((event, nextSession) => {
            logDebug('RootNavigatorSession', 'Auth state changed', {
                event,
                hasSession: !!nextSession,
            });

            if (isMounted) {
                // These two bring the account as the server has it now; the others, the stored copy.
                updateSession(nextSession, event === 'USER_UPDATED' || event === 'TOKEN_REFRESHED');
            }
        });

        const linkingSubscription = Linking.addEventListener('url', ({ url }) => {
            void handleIncomingUrl(url);
        });
        const appStateSubscription = AppState.addEventListener(
            'change',
            handleAppStateChange,
        );

        return () => {
            isMounted = false;
            authSubscription.unsubscribe();
            linkingSubscription.remove();
            appStateSubscription.remove();
        };
    }, []);

    return {
        session,
        loading,
        hasSession: !!session,
    };
}
