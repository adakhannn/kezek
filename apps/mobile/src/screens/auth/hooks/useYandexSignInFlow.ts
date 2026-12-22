import { useEffect, useRef, useState } from 'react';
import * as WebBrowser from 'expo-web-browser';

import { useLanguage, type MobileI18nKey } from '../../../i18n';
import { hasActiveSession, waitForSession } from '../../../lib/authSession';
import { getErrorMessage } from '../../../lib/errors';
import { logError } from '../../../lib/log';
import { beginYandexSignIn, forgetYandexSignIn, onYandexRefusal, takeYandexRefusal, YANDEX_RETURN_URL, yandexReturnParam } from '../../../lib/yandexSignIn';
import { handleDeepLinkAuth, settleAuthCallbacks } from '../../../navigation/useRootNavigationSession';
import { type AuthUiState, transitionAuthUiState } from './authUiState';

/** The browser may close a moment before its link reaches the app. */
const RETURN_GRACE_MS = 500;

const RETURN_ERROR_TEXT: Record<string, MobileI18nKey> = {
    email_taken: 'auth.yandex.error.emailTaken',
    yandex_unavailable: 'auth.yandex.error.unavailable',
};

type ShowToast = (message: string, type: 'success' | 'error' | 'info' | 'warning') => void;

/** The window closed without a link: the app's own listener may have it, or be about to get it. */
async function sessionArrivedElsewhere(): Promise<boolean> {
    await settleAuthCallbacks();
    if (await hasActiveSession()) return true;
    if (await waitForSession(RETURN_GRACE_MS)) return true;
    await settleAuthCallbacks();
    return hasActiveSession();
}

/**
 * Yandex sign-in in the browser (audit U3). After the app was closed the root listener redeems the link with
 * the secret kept on the device; what it could not redeem is said here.
 */
export function useYandexSignInFlow({ apiUrl, showToast }: { apiUrl: string; showToast: ShowToast }) {
    const { t } = useLanguage();
    const [yandexState, setYandexState] = useState<AuthUiState>('idle');
    const inProgressRef = useRef(false);

    const succeed = () => {
        setYandexState((prev) => transitionAuthUiState(prev, 'succeed'));
        showToast(t('auth.signedIn'), 'success');
    };
    const cancel = () => {
        setYandexState((prev) => transitionAuthUiState(prev, 'cancel'));
        showToast(t('auth.signIn.cancelled'), 'info');
    };
    const fail = (message: string) => {
        setYandexState((prev) => transitionAuthUiState(prev, 'fail'));
        showToast(message, 'error');
    };
    // «Отмена» on the Yandex page is the person's choice, not a failure.
    const refuse = (error: string) =>
        error === 'access_denied' ? cancel() : fail(t(RETURN_ERROR_TEXT[error] ?? 'auth.yandex.error.failed'));

    const sayLateRefusal = () => {
        if (inProgressRef.current) return;
        const error = takeYandexRefusal();
        // The secret stays for its ten minutes: the link may be somebody else's, and the real one still to come.
        if (error) refuse(error);
    };
    const sayLateRefusalRef = useRef(sayLateRefusal);
    useEffect(() => {
        sayLateRefusalRef.current = sayLateRefusal;
    });
    useEffect(() => {
        const say = () => sayLateRefusalRef.current();
        say();
        return onYandexRefusal(say);
    }, []);

    const handleYandexSignIn = async () => {
        if (inProgressRef.current) return;
        inProgressRef.current = true;
        takeYandexRefusal();
        setYandexState((prev) => transitionAuthUiState(prev, 'start'));

        try {
            const result = await WebBrowser.openAuthSessionAsync(await beginYandexSignIn(apiUrl), YANDEX_RETURN_URL);
            if (result.type === 'success' && result.url) {
                const refusal = yandexReturnParam(result.url, 'error');
                if (refusal) return refuse(refusal);
                await handleDeepLinkAuth(result.url, apiUrl);
                return (await hasActiveSession()) ? succeed() : fail(t('auth.yandex.error.failed'));
            }
            if (await sessionArrivedElsewhere()) return succeed();
            const refusal = takeYandexRefusal();
            return refusal ? refuse(refusal) : cancel();
        } catch (error: unknown) {
            logError('SignInScreen', 'Yandex sign in error', error);
            fail(getErrorMessage(error, t('auth.yandex.error.failed'), t));
        } finally {
            // Redeemed or given up: an unused secret has no reason to stay.
            await forgetYandexSignIn().catch(() => undefined);
            takeYandexRefusal();
            inProgressRef.current = false;
        }
    };

    return { yandexState, handleYandexSignIn };
}
