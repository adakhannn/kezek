import 'server-only';

import type { DeskDay, DeskOverview } from '@shared-client/reception';

import { deskSecret, receptionConfigured } from './config';
import { secretLabel } from './device';

import { logError } from '@/lib/log';
import { isMissingFunction } from '@/lib/scheduling/branchClosuresPublic';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { getServiceClient } from '@/lib/supabaseService';
import { nullableArg } from '@/lib/supabaseTypes';

/**
 * What the pages show of the desk. Null: nothing to mention: the server has no secret, the business has no desk, the reader is not the one, or
 * the database is of before 20261231320000. `failed`: there is a desk, and it could not be read.
 */
export async function loadDeskOverview(bizId: string, userId: string): Promise<DeskOverview | 'failed' | null> {
    const secret = deskSecret();
    if (!secret) return null;
    const admin = getServiceClient();
    try {
        if (!(await isBusinessOwner({ admin, userId, bizId }))) return null;
        const { data, error } = await admin.rpc('desk_overview', { p_biz: bizId, p_actor: userId, p_label: secretLabel(secret) });
        if (error) throw error;
        const view = data as unknown as DeskOverview | { enabled: false };
        return view.enabled ? view : null;
    } catch (error) {
        if (isMissingFunction(error)) return null;
        logError('Reception', 'The desk of the owner could not be loaded', { bizId, error });
        return 'failed';
    }
}

/** The first day of the owner's page, so that it opens with it; null: it could not be read, and the page asks for it again. `day`: null is today. */
export async function loadDeskDay(bizId: string, branchId: string, day: string | null, userId: string): Promise<DeskDay | null> {
    const { data, error } = await getServiceClient().rpc('desk_day', { p_biz: bizId, p_branch: branchId, p_day: nullableArg(day), p_actor: userId });
    if (error) logError('Reception', 'The day of the reception could not be loaded', { bizId, branchId, error });
    return error ? null : data as unknown as DeskDay;
}

/** Whether the cabinet's menu has «Ресепшен»: the business has it, and the reader is its owner. */
export async function loadDeskInMenu(bizId: string, userId: string): Promise<boolean> {
    try {
        return (await loadDeskEnabled(bizId)) === true && await isBusinessOwner({ admin: getServiceClient(), userId, bizId });
    } catch (error) {
        logError('Reception', 'The owner of the desk could not be checked', { bizId, error });
        return false;
    }
}

/** For the platform admin's page of a business. Null: the desk does not exist on this server. */
export async function loadDeskEnabled(bizId: string): Promise<boolean | null> {
    if (!receptionConfigured()) return null;
    const { data, error } = await getServiceClient().rpc('desk_enabled', { p_biz: bizId });
    if (error) {
        if (!isMissingFunction(error)) logError('Reception', 'The switch of the desk could not be read', { bizId, error });
        return null;
    }
    return data === true;
}
