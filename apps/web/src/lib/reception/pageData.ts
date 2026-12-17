import 'server-only';

import { deskSecret, receptionConfigured } from './config';
import { readPinPlaces, type DeskOverview, type DeskPinPlace } from './ownerHttp';
import { secretLabel } from './pin';

import { logError } from '@/lib/log';
import { isMissingFunction } from '@/lib/scheduling/branchClosuresPublic';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { getServiceClient } from '@/lib/supabaseService';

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

export async function loadPinPlaces(userId: string): Promise<DeskPinPlace[]> {
    const secret = deskSecret();
    if (!secret) return [];
    try {
        return await readPinPlaces(getServiceClient(), userId, secret);
    } catch (error) {
        if (!isMissingFunction(error)) logError('Reception', 'The places of a desk PIN could not be loaded', { error });
        return [];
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
