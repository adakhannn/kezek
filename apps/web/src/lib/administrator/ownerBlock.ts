import 'server-only';

import { readAdministrators, type AdministratorsView } from './team';

import type { ManagerAccess } from '@/lib/bizContextResolver';
import { logError } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * The block «Администраторы» of the staff page: nothing for who is not the owner; `view: null` when it could not be read
 * (also on a database without 20261231300000), and the rest of the page still works.
 */
export async function loadOwnerAdministrators(
    { bizId, userId, access }: { bizId: string; userId: string; access: ManagerAccess },
): Promise<{ view: AdministratorsView | null; branches: Array<{ id: string; name: string }> } | null> {
    if (access !== 'owner') return null;
    const admin = getServiceClient();
    try {
        const [result, branches] = await Promise.all([
            readAdministrators(admin, bizId, userId),
            admin.from('branches').select('id, name').eq('biz_id', bizId).eq('is_active', true).order('name'),
        ]);
        if (branches.error) throw branches.error;
        return { view: result.ok ? result.view : null, branches: (branches.data ?? []).map(({ id, name }) => ({ id, name: name ?? '' })) };
    } catch (error) {
        logError('Administrators', 'The block of administrators could not be loaded', { bizId, error });
        return { view: null, branches: [] };
    }
}
