import { MOBILE_CODE_CHALLENGE_RE } from '@/lib/mobileExchangeService';

/**
 * Yandex sign-in started by the mobile app (audit U3). The app opens the start route in the browser with
 * the SHA-256 of a secret it keeps. The challenge is stored with the one-time state, so the callback binds
 * the grant to the app that began the attempt; the link back carries a one-time code, never a session.
 */
const APP_RETURN_URL = 'kezek://auth/yandex';
const APP_RETURN_PATH = '/auth/app-return';

export function isAppChallenge(value: string | null): value is string {
    return value !== null && MOBILE_CODE_CHALLENGE_RE.test(value);
}

/** What the state record keeps as the return path of an attempt started by the app. */
export function appReturnPath(challenge: string): string {
    return `${APP_RETURN_PATH}?challenge=${challenge}`;
}

export function appChallengeFromReturnPath(returnPath: string): string | null {
    const url = new URL(returnPath, 'https://kezek.local');
    if (url.pathname !== APP_RETURN_PATH) return null;
    const challenge = url.searchParams.get('challenge');
    return isAppChallenge(challenge) ? challenge : null;
}

export function appReturnUrl(result: { code: string } | { error: string }): string {
    return `${APP_RETURN_URL}?${new URLSearchParams(result)}`;
}

/** The app maps codes to its own texts: a sentence written for the site's page is not passed on. */
export function appErrorFromRedirect(redirectUrl: string): string {
    const error = new URL(redirectUrl).searchParams.get('error') ?? '';
    return /^[a-z_]{1,40}$/.test(error) ? error : 'yandex_failed';
}
