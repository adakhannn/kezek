import { logWarn } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';
import { runYandexOAuthCallback } from '@/lib/yandexAuthCallbackService';
import type {
    YandexUserInfo,
} from '@/lib/yandexAuthCallbackService';
import { getYandexCallbackUrl, getYandexOAuthCredentials, getYandexPublicOrigin } from '@/lib/yandexOAuthConfig';

type Failure = {
    ok: false;
    redirectUrl: string;
};

type Success = {
    ok: true;
    redirectUrl: string;
};

export type YandexAuthCallbackRouteResult = Failure | Success;

function buildAuthFailureRedirect(origin: string, code: string): YandexAuthCallbackRouteResult {
    return {
        ok: false,
        redirectUrl: `${origin}/auth/sign-in?error=${encodeURIComponent(code)}`,
    };
}

export async function runYandexAuthCallbackRoute({
    requestUrl,
    env,
    fetchImpl = fetch,
    linkUserId,
    appCodeChallenge,
}: {
    requestUrl: string;
    env: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    linkUserId?: string;
    /** The app began the sign-in: it gets a one-time grant bound to this challenge, not a session. */
    appCodeChallenge?: string;
}): Promise<YandexAuthCallbackRouteResult> {
    const { searchParams } = new URL(requestUrl);
    const code = searchParams.get('code');
    const error = searchParams.get('error');
    const redirectTo = searchParams.get('redirect') || '/';

    const origin = getYandexPublicOrigin(requestUrl, env);
    const redirectUri = getYandexCallbackUrl(requestUrl, env);
    const credentials = getYandexOAuthCredentials(env);

    if (error) {
        return {
            ok: false,
            redirectUrl: `${origin}/auth/sign-in?error=${encodeURIComponent(error)}`,
        };
    }

    if (!code) {
        return {
            ok: false,
            redirectUrl: `${origin}/auth/sign-in?error=no_code`,
        };
    }

    if (!credentials) {
        logWarn('YandexAuth', 'OAuth credentials are not configured');
        return buildAuthFailureRedirect(origin, 'yandex_unavailable');
    }

    let yandexUser: YandexUserInfo;
    try {
        const tokenResponse = await fetchImpl('https://oauth.yandex.ru/token', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams({
                grant_type: 'authorization_code',
                code,
                client_id: credentials.clientId,
                client_secret: credentials.clientSecret,
                redirect_uri: redirectUri,
            }),
        });

        if (!tokenResponse.ok) {
            logWarn('YandexAuth', 'Token exchange failed', { status: tokenResponse.status });
            return buildAuthFailureRedirect(origin, 'yandex_exchange_failed');
        }

        const tokenData = (await tokenResponse.json()) as { access_token?: string };
        if (!tokenData.access_token) {
            logWarn('YandexAuth', 'Token exchange returned no access token');
            return buildAuthFailureRedirect(origin, 'yandex_exchange_failed');
        }

        const userResponse = await fetchImpl('https://login.yandex.ru/info', {
            headers: {
                Authorization: `OAuth ${tokenData.access_token}`,
            },
        });

        if (!userResponse.ok) {
            logWarn('YandexAuth', 'User info request failed', { status: userResponse.status });
            return buildAuthFailureRedirect(origin, 'yandex_profile_failed');
        }

        yandexUser = (await userResponse.json()) as YandexUserInfo;
    } catch (error) {
        logWarn('YandexAuth', 'OAuth callback request failed', error);
        return buildAuthFailureRedirect(origin, 'yandex_exchange_failed');
    }
    const admin = getServiceClient();

    const result = await runYandexOAuthCallback({
        admin,
        yandexUser,
        origin,
        redirectTo,
        linkUserId,
        ...(appCodeChallenge ? { appCodeChallenge } : {}),
    });

    return {
        ok: true,
        redirectUrl: result.redirectUrl,
    };
}
