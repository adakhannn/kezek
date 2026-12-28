import { isAuthSessionMissingError, type SupabaseClient } from '@supabase/supabase-js';

import { BizAccessError } from './authDiagnostics';
import {
    type BizContextDiagnostics,
    readCurrentBusiness,
    resolveForSuperAdmin,
    resolveFromCurrentBusiness,
    resolveFromOwnerId,
    resolveFromUserRoles,
} from './bizContextResolutionStrategies';
import {
    buildNoBizAccessDiagnostics,
    checkIsSuperAdmin,
    createBizServiceClient,
    getBizResolutionMethod,
} from './bizContextRuntimeHelpers';
import { logDebug, logError, logWarn } from './log';
import { isInvalidRefreshTokenError } from './supabaseAuthRecovery';
import { createSupabaseServerClient } from './supabaseHelpers';

export type ManagerBusinessContext = {
    id: string;
    name: string | null;
    /**
     * Reserved for presentation until city_id is resolved through a canonical
     * city directory. The businesses table intentionally has no text city
     * column, so callers must not make a PostgREST selection for `city`.
     */
    city: string | null;
    slug: string | null;
    rating_score: number | null;
    tz: string | null;
    owner_id: string | null;
    branch_limit: number | null;
    contact_phone: string | null;
    contact_whatsapp: string | null;
    contact_email: string | null;
    website_url: string | null;
    /** false: the place opens only by its link (docs/EXAMPLE_PLACE.md). */
    in_catalog: boolean;
};

/**
 * Business identity is part of the authorized context: read with the same narrowly scoped client, so pages do not
 * repeat RLS-sensitive identity lookups or receive a service client.
 */
async function readBusinessMetadata(serviceClient: SupabaseClient, bizId: string) {
    return serviceClient
        .from('businesses')
        .select('id,name,slug,rating_score,tz,owner_id,branch_limit,contact_phone,contact_whatsapp,contact_email,website_url,in_catalog')
        .eq('id', bizId)
        .maybeSingle<Omit<ManagerBusinessContext, 'city'>>();
}

/** Supabase Auth error codes that mean the token or session itself was rejected. */
const REJECTED_SESSION_CODES = new Set([
    'bad_jwt', 'no_authorization', 'session_not_found', 'session_expired',
    'refresh_token_not_found', 'refresh_token_already_used', 'user_not_found', 'user_banned',
]);

/**
 * Выбор текущего бизнеса для кабинета менеджмента.
 * Логика перенесена из getBizContextForManagers (authBiz.ts).
 * Использует подфункции: resolveForSuperAdmin, resolveFromCurrentBusiness, resolveFromUserRoles, resolveFromOwnerId.
 * @see docs/BIZ_CONTEXT_RESOLVER_ADR.md — приоритеты выбора и сценарии.
 */
export async function resolveBizContextForManagers() {
    const startTime = Date.now();
    const supabase = await createSupabaseServerClient();

    logDebug('AuthBiz', 'Starting business context resolution');
    const { data: userData, error: eUser } = await supabase.auth.getUser();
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

    const serviceClient: SupabaseClient = await createBizServiceClient(supabase);
    // Each read is a round trip to Supabase and every cabinet page waits for all of them: what does not depend on
    // one another is read together.
    const [isSuper, current] = await Promise.all([
        checkIsSuperAdmin({ supabase, userId }),
        readCurrentBusiness(serviceClient, userId),
    ]);
    const currentBizId = current.data?.biz_id ? String(current.data.biz_id) : null;

    const diagnostics: BizContextDiagnostics = {
        checkedSuperAdmin: isSuper,
        checkedUserRoles: false,
        checkedOwnerId: false,
    };

    const resolveBizId = async (): Promise<string | undefined> => {
        if (isSuper) return resolveForSuperAdmin(serviceClient, userId, current);
        const chosen = await resolveFromCurrentBusiness(serviceClient, userId, diagnostics, current);
        if (chosen || diagnostics.hasCurrentBizRecord) return chosen;
        return (await resolveFromUserRoles(serviceClient, userId, diagnostics))
            ?? resolveFromOwnerId(serviceClient, userId, diagnostics);
    };
    // The chosen business is read while the access to it is checked; it is used only if the check allows that business.
    const [bizId, currentMetadata] = await Promise.all([
        resolveBizId(),
        currentBizId ? readBusinessMetadata(serviceClient, currentBizId) : null,
    ]);

    if (!bizId) {
        const totalTime = Date.now() - startTime;
        const diagnosticsData = buildNoBizAccessDiagnostics(diagnostics);
        // Not an error: a client or a master opened the owner's cabinet and is told so.
        logDebug('AuthBiz', 'NO_BIZ_ACCESS: Business not found for user', {
            userId,
            isSuperAdmin: isSuper,
            diagnostics: {
                ...diagnostics,
                totalResolutionTimeMs: totalTime,
            },
            resolutionSteps: diagnosticsData,
        });
        throw new BizAccessError('NO_BIZ_ACCESS', undefined, diagnosticsData);
    }

    const totalTime = Date.now() - startTime;
    logDebug('AuthBiz', 'Business context resolved successfully', {
        userId,
        userEmail,
        bizId,
        isSuperAdmin: isSuper,
        resolutionTimeMs: totalTime,
        resolutionMethod: getBizResolutionMethod({ isSuper, diagnostics }),
    });
    const businessResult = currentMetadata && bizId === currentBizId
        ? currentMetadata
        : await readBusinessMetadata(serviceClient, bizId);
    const business = businessResult.data
        ? { ...businessResult.data, city: null }
        : null;

    if (!business) {
        logWarn('AuthBiz', 'Resolved business metadata is unavailable', {
            userId,
            bizId,
            error: businessResult.error?.message,
            errorCode: businessResult.error?.code,
        });
    }

    return { supabase, userId, bizId, business };
}

