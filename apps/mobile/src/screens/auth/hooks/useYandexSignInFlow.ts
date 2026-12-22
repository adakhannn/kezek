import { useRef, useState } from 'react';
import * as WebBrowser from 'expo-web-browser';

import { useLanguage, type MobileI18nKey } from '../../../i18n';
import { hasActiveSession, waitForSession } from '../../../lib/authSession';
import { getErrorMessage } from '../../../lib/errors';
import { logError } from '../../../lib/log';
import { beginYandexSignIn, forgetYandexSignIn, YANDEX_RETURN_URL, yandexReturnParam } from '../../../lib/yandexSignIn';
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
 * Yandex sign-in in the browser (audit U3). A return after the app was closed needs nothing here:
 * the root listener redeems the link with the secret kept on the device.
 */
export function useYandexSignInFlow({ apiUrl, showToast }: { apiUrl: string; showToast: ShowToast }) {
    const { t } = useLanguage();
    const [yandexState, setYandexState] = useState<AuthUiState>('idle');
    const inProgressRef = useRef(false);

    const handleYandexSignIn = async () => {
        if (inProgressRef.current) return;
        inProgressRef.current = true;
        setYandexState((prev) => transitionAuthUiState(prev, 'start'));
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

        try {
            const result = await WebBrowser.openAuthSessionAsync(await beginYandexSignIn(apiUrl), YANDEX_RETURN_URL);
            if (result.type === 'success' && result.url) {
                const refusal = yandexReturnParam(result.url, 'error');
                // «Отмена» on the Yandex page is the person's choice, not a failure.
                if (refusal === 'access_denied') return cancel();
                if (refusal) return fail(t(RETURN_ERROR_TEXT[refusal] ?? 'auth.yandex.error.failed'));
                await handleDeepLinkAuth(result.url, apiUrl);
                return (await hasActiveSession()) ? succeed() : fail(t('auth.yandex.error.failed'));
            }
            return (await sessionArrivedElsewhere()) ? succeed() : cancel();
        } catch (error: unknown) {
            logError('SignInScreen', 'Yandex sign in error', error);
            fail(getErrorMessage(error, t('auth.yandex.error.failed'), t));
        } finally {
            // Redeemed or given up: an unused secret has no reason to stay.
            await forgetYandexSignIn().catch(() => undefined);
            inProgressRef.current = false;
        }
    };

    return { yandexState, handleYandexSignIn };
}
