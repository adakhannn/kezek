import { checkCurrentUserIsSuperAdmin } from '@/lib/adminAccess';
import { createErrorResponse } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';

/** Message for a role lookup that failed (answered with 503, never as "no access"). */
export const ACCESS_CHECK_FAILED_MESSAGE = 'Не удалось проверить права доступа';

/** 503 `service_unavailable` for a role lookup that failed (RPC error or throw): not a client error, not "no access". */
export function accessCheckUnavailableResponse() {
    return createErrorResponse('service_unavailable', ACCESS_CHECK_FAILED_MESSAGE, undefined, 503);
}

/** Cookie-authenticated global administrator, checked before privileged work. */
export async function requireCurrentSuperAdmin() {
    try {
        const supabase = await createSupabaseServerClient();
        const { data, error: authError } = await supabase.auth.getUser();
        if (authError || !data.user) {
            return { ok: false as const, response: createErrorResponse('auth', 'Не авторизован', undefined, 401) };
        }
        const { isSuperAdmin, error } = await checkCurrentUserIsSuperAdmin(supabase, data.user.id);
        if (error) {
            logError('AdminHttpAccess', 'Super admin check failed', error);
            return { ok: false as const, response: accessCheckUnavailableResponse() };
        }
        if (!isSuperAdmin) {
            return { ok: false as const, response: createErrorResponse('forbidden', 'Доступ запрещен', undefined, 403) };
        }
        return { ok: true as const, user: data.user, supabase };
    } catch (error) {
        logError('AdminHttpAccess', 'Admin access check failed', error);
        return { ok: false as const, response: accessCheckUnavailableResponse() };
    }
}
