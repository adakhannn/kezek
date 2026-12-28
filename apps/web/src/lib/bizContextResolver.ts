import { isAuthSessionMissingError } from '@supabase/supabase-js';

import { BizAccessError } from './authDiagnostics';
import { type BizContextDiagnostics, chooseManagerBusiness, readManagerBusinessRows } from './bizContextResolutionStrategies';
import { buildNoBizAccessDiagnostics, checkIsSuperAdmin, createBizServiceClient } from './bizContextRuntimeHelpers';
import { getUserAndReadAhead } from './callerAhead';
import { logDebug, logError, logWarn } from './log';
import { isInvalidRefreshTokenError } from './supabaseAuthRecovery';
import { createSupabaseServerClient } from './supabaseHelpers';

export type { ManagerAccess, ManagerBusinessContext } from './bizContextResolutionStrategies';

/** Supabase Auth error codes that mean the token or session itself was rejected. */
const REJECTED_SESSION_CODES = new Set([
    'bad_jwt', 'no_authorization', 'session_not_found', 'session_expired',
    'refresh_token_not_found', 'refresh_token_already_used', 'user_not_found', 'user_banned',
]);

/**
 * Выбор текущего бизнеса для кабинета менеджмента: { supabase, userId, bizId, business, access }.
 * `access` отвечает на вопрос «это владелец или супер-администратор»: странице не нужно спрашивать об этом базу ещё раз.
 * @see docs/BIZ_CONTEXT_RESOLVER_ADR.md — приоритеты выбора и сценарии.
 */
export async function resolveBizContextForManagers() {
    const startTime = Date.now();
    const supabase = await createSupabaseServerClient();

    logDebug('AuthBiz', 'Starting business context resolution');
    const readRows = async (userId: string) => readManagerBusinessRows(await createBizServiceClient(supabase), userId);
    // The rows are read for the account that the token names and used only when getUser() has named the same one.
    const { data: userData, error: eUser, ahead } = await getUserAndReadAhead(supabase, readRows);
    if (eUser) {
        const authStatus = typeof eUser.status === 'number' ? eUser.status : 0;
        const authCode = typeof eUser.code === 'string' ? eUser.code : '';
        // A 4xx answer concerns the caller's token (KEZEK-WEB-7): a warning, not a Sentry error.
        // 5xx and network failures (status 0) stay errors.
        const clientError = authStatus >= 400 && authStatus < 500;
        (clientError ? logWarn : logError)('AuthBiz', 'User authentication failed', {
            error: eUser?.message,
            hasUser: !!userData?.user,
            errorCode: eUser?.code,
            errorStatus: eUser?.status,
        });
        // GoTrue answers 400 for some rejected tokens (bad_jwt, an expired or reused refresh token);
        // those must reach the sign-in redirect / 401 like a 401/403, not a 503. An unknown 400
        // (e.g. provider configuration) and 429 stay SERVICE_UNAVAILABLE: the session may be fine.
        const isRejectedSession = isAuthSessionMissingError(eUser) || isInvalidRefreshTokenError(eUser)
            || authStatus === 401 || authStatus === 403 || REJECTED_SESSION_CODES.has(authCode);
        if (!isRejectedSession) {
            throw new BizAccessError('SERVICE_UNAVAILABLE', 'AUTH_SERVICE_UNAVAILABLE');
        }
        throw new BizAccessError('NOT_AUTHENTICATED', 'UNAUTHORIZED');
    }
    if (!userData?.user) {
        throw new BizAccessError('NOT_AUTHENTICATED', 'UNAUTHORIZED');
    }
    const userId = userData.user.id;
    const userEmail = userData.user.email;
    logDebug('AuthBiz', 'User authenticated', { userId, email: userEmail });

    const diagnostics: BizContextDiagnostics = {
        checkedSuperAdmin: false,
        checkedUserRoles: false,
        checkedOwnerId: false,
    };
    const chosen = await chooseManagerBusiness({
        admin: await createBizServiceClient(supabase),
        userId,
        rows: ahead ?? await readRows(userId),
        isSuperAdmin: () => checkIsSuperAdmin({ supabase, userId }),
        diagnostics,
    });

    if (!chosen) {
        const totalTime = Date.now() - startTime;
        const diagnosticsData = buildNoBizAccessDiagnostics(diagnostics);
        // Not an error: a client or a master opened the owner's cabinet and is told so.
        logDebug('AuthBiz', 'NO_BIZ_ACCESS: Business not found for user', {
            userId,
            diagnostics: {
                ...diagnostics,
                totalResolutionTimeMs: totalTime,
            },
            resolutionSteps: diagnosticsData,
        });
        throw new BizAccessError('NO_BIZ_ACCESS', undefined, diagnosticsData);
    }

    const { bizId, business, access, via } = chosen;
    logDebug('AuthBiz', 'Business context resolved successfully', {
        userId,
        userEmail,
        bizId,
        access,
        resolutionTimeMs: Date.now() - startTime,
        resolutionMethod: via,
    });
    if (!business) logWarn('AuthBiz', 'Resolved business metadata is unavailable', { userId, bizId });

    return { supabase, userId, bizId, business, access };
}

