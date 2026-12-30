import {
    isAuthSessionMissingError,
    isInvalidRefreshTokenError,
    isSessionCookie,
    isSignedOutAnswer,
    isSupabaseAuthCookie,
} from '@/lib/supabaseAuthRecovery';

describe('Supabase auth recovery', () => {
    it('recognizes the normal signed-out state', () => {
        expect(isAuthSessionMissingError({ name: 'AuthSessionMissingError' })).toBe(true);
        expect(isAuthSessionMissingError({ name: 'AuthApiError' })).toBe(false);
    });

    it('takes for signed out only whom Supabase Auth has said so of', () => {
        for (const error of [{ name: 'AuthSessionMissingError', status: 400 }, { name: 'AuthApiError', status: 400, code: 'refresh_token_not_found' }, { status: 401 }, { status: 403, code: 'user_banned' }, { status: 404 }]) {
            expect(isSignedOutAnswer(error)).toBe(true);
        }
        for (const error of [null, undefined, new Error('fetch failed'), { name: 'AuthRetryableFetchError', status: 0 }, { status: 408 }, { status: 409, code: 'conflict' }, { status: 429 }, { status: 500 }, { status: 503 }]) {
            expect(isSignedOutAnswer(error)).toBe(false);
        }
    });

    it('recognizes invalid refresh-token errors', () => {
        expect(isInvalidRefreshTokenError({ code: 'refresh_token_not_found' })).toBe(true);
        expect(isInvalidRefreshTokenError({ message: 'Invalid Refresh Token: Refresh Token Not Found' })).toBe(true);
        expect(isInvalidRefreshTokenError({ code: 'unexpected_failure' })).toBe(false);
    });

    it('only selects Supabase session cookies for cleanup', () => {
        expect(isSupabaseAuthCookie('sb-project-auth-token')).toBe(true);
        expect(isSupabaseAuthCookie('sb-project-auth-token.0')).toBe(true);
        expect(isSupabaseAuthCookie('sb-project-auth-token-code-verifier')).toBe(true);
        expect(isSupabaseAuthCookie('NEXT_LOCALE')).toBe(false);
        expect(isSupabaseAuthCookie('other-session')).toBe(false);
    });

    it('tells a session from a sign-in that is under way', () => {
        for (const name of ['sb-project-auth-token', 'sb-project-auth-token.0', 'sb-project-auth-token.12']) expect(isSessionCookie(name)).toBe(true);
        for (const name of ['sb-project-auth-token-code-verifier', 'sb-project-auth-token-code-verifier.0', 'kezek_viewer']) expect(isSessionCookie(name)).toBe(false);
    });
});
