import type { ManagerAccess } from './bizContextResolver';
import { logWarn } from './log';
import { createSupabaseAdminClient } from './supabaseHelpers';

export type StaffApplicationSummary = { pending: number | null } | null;

/** Applications of masters that wait for an answer. Only the owner answers them; `access` comes from the resolved business context. */
export async function loadStaffApplicationSummary(bizId: string, access: ManagerAccess): Promise<StaffApplicationSummary> {
    if (access !== 'owner') return null;
    try {
        const { count, error } = await createSupabaseAdminClient().from('business_role_applications')
            .select('id', { count: 'exact', head: true })
            .eq('biz_id', bizId).eq('requested_role', 'staff').eq('status', 'pending');
        if (error) {
            logWarn('StaffApplicationSummary', 'Count unavailable', { code: error.code });
            return { pending: null };
        }
        return { pending: count ?? 0 };
    } catch {
        logWarn('StaffApplicationSummary', 'Count unavailable');
        return { pending: null };
    }
}
