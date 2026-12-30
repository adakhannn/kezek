import { AUTH_BUSY_STATUSES } from '@shared-client/busyAuth';

type AuthErrorLike = {
    code?: unknown;
    status?: unknown;
    message?: unknown;
    name?: unknown;
};

export function isAuthSessionMissingError(error: unknown): boolean {
    return Boolean(
        error &&
            typeof error === 'object' &&
            (error as AuthErrorLike).name === 'AuthSessionMissingError',
    );
}

/** Supabase Auth has answered that there is no such session or account. A lost connection, a busy and a broken service have not said so. */
export function isSignedOutAnswer(error: unknown): boolean {
    if (isAuthSessionMissingError(error)) return true;
    const status = Number((error as AuthErrorLike | null)?.status);
    return status >= 400 && status < 500 && !AUTH_BUSY_STATUSES.includes(status);
}

export function isInvalidRefreshTokenError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;

    const { code, message } = error as AuthErrorLike;
    return (
        code === 'refresh_token_not_found' ||
        code === 'refresh_token_already_used' ||
        (typeof message === 'string' && /invalid refresh token|refresh token not found/i.test(message))
    );
}

/** Of a session, or of a sign-in that is under way. */
export function isSupabaseAuthCookie(name: string): boolean {
    return /^sb-.+-auth-token(?:-code-verifier)?(?:\.\d+)?$/.test(name);
}

export const isSessionCookie = (name: string): boolean => /^sb-.+-auth-token(?:\.\d+)?$/.test(name);
