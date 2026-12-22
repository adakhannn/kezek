import { NextResponse } from 'next/server';

import { sanitizeAuthReturnPath } from '@/lib/authReturnUrl';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { appReturnPath, appReturnUrl, isAppChallenge } from '@/lib/yandexAppReturn';
import { getYandexCallbackUrl, getYandexOAuthCredentials, getYandexPublicOrigin } from '@/lib/yandexOAuthConfig';
import { createYandexOAuthState } from '@/lib/yandexOAuthState';

export const dynamic = 'force-dynamic';

async function startSignIn(request: Request) {
    const requestUrl = new URL(request.url);
    const credentials = getYandexOAuthCredentials();
    const challenge = requestUrl.searchParams.get('app_challenge');
    const forApp = challenge !== null;
    const unavailable = () => NextResponse.redirect(
        forApp
            ? appReturnUrl({ error: 'yandex_unavailable' })
            : new URL('/auth/sign-in?error=yandex_unavailable', getYandexPublicOrigin(request.url)),
    );
    // A damaged challenge could never be redeemed: refused before the person signs in at Yandex.
    if (forApp && !isAppChallenge(challenge)) return NextResponse.redirect(appReturnUrl({ error: 'yandex_state' }));
    const redirect = forApp ? appReturnPath(challenge) : sanitizeAuthReturnPath(requestUrl.searchParams.get('redirect'));

    if (!credentials) return unavailable();

    let state: string;
    try {
        state = await createYandexOAuthState('sign_in', null, redirect);
    } catch {
        return unavailable();
    }
    const authorizeUrl = new URL('https://oauth.yandex.ru/authorize');
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('client_id', credentials.clientId);
    authorizeUrl.searchParams.set('redirect_uri', getYandexCallbackUrl(request.url));
    authorizeUrl.searchParams.set('state', state);
    // Another app on the phone can start an attempt with its own challenge and catch the kezek:// return. The person
    // must therefore see Yandex ask and agree every time; without this Yandex answers silently for a returning person.
    if (forApp) authorizeUrl.searchParams.set('force_confirm', 'yes');

    const response = NextResponse.redirect(authorizeUrl);
    response.cookies.set('kezek_yandex_sign_in_state', state, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 10 * 60,
    });
    response.cookies.set('kezek_yandex_return_path', redirect, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 10 * 60,
    });
    return response;
}

export async function GET(request: Request) {
    return withRateLimit(request, { ...RateLimitConfigs.auth, maxRequests: 20, keyPrefix: 'yandex-sign-in-start' }, () => startSignIn(request), "/api/auth/yandex/start");
}
