import { managerAccessToBusiness } from '@/lib/businessManagerAccess';
import { logWarn } from '@/lib/log';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * Whether the signed-in viewer of a public business page owns or manages that business. The
 * «ещё готовится» page then shows the owner the way to the launch steps. Any failure answers
 * `false`: the viewer simply sees what a client sees.
 */
export async function viewerManagesBusiness(bizId: string): Promise<boolean> {
    try {
        const supabase = await createSupabaseServerClient();
        const { data } = await supabase.auth.getUser();
        const userId = data.user?.id;
        if (!userId) return false;
        return (await managerAccessToBusiness(getServiceClient(), userId, bizId)) === 'manager';
    } catch (error) {
        logWarn('PublicBusinessViewer', 'Could not check whether the viewer manages the business', { bizId, error });
        return false;
    }
}
