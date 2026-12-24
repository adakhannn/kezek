import { logError } from '@/lib/log';
import type { getServiceClient } from '@/lib/supabaseService';

type Admin = ReturnType<typeof getServiceClient>;

export type QueueAvailabilityBranch = {
    branch_id: string;
    /** Masters who still take people from the queue in this branch today; a branch without them is not in the list. */
    open_staff: number;
    /** The branch has coordinates and the business a radius: the join asks for the phone's position. */
    needs_location: boolean;
};

export type QueueAvailability = {
    /** The business lets clients queue themselves (walk_in_queue_mode = 'clients'). */
    enabled: boolean;
    /** The setting of the salon. The branches below have passed it already; an installed app looks at it together with open_staff. */
    requires_shift: boolean;
    branches: QueueAvailabilityBranch[];
};

const OFF: QueueAvailability = { enabled: false, requires_shift: false, branches: [] };

/**
 * Whether a salon page shows «Живая очередь» (docs/WALK_IN_QUEUE.md §11): the branches where a master still takes people today, by the rule
 * of the join itself (public.walk_in_masters_today). Nothing about clients or tickets; how many wait and for how long the preview
 * says. Not found when the business is not approved.
 */
export async function readQueueAvailability(admin: Admin, bizId: string, scope: string): Promise<QueueAvailability | null | 'error'> {
    const business = await admin
        .from('businesses')
        .select('id,is_approved,walk_in_queue_mode,walk_in_requires_shift,walk_in_join_radius_m')
        .eq('id', bizId)
        .maybeSingle();
    if (business.error) {
        logError(scope, 'Failed to read the queue settings', { bizId, error: business.error });
        return 'error';
    }
    const row = business.data;
    if (!row || row.is_approved !== true) return null;
    if (row.walk_in_queue_mode !== 'clients') return OFF;

    const [branches, masters] = await Promise.all([
        admin.from('branches').select('id,lat,lon').eq('biz_id', bizId).eq('is_active', true),
        admin.rpc('walk_in_masters_today', { p_biz: bizId }),
    ]);
    const failure = branches.error ?? masters.error;
    if (failure) {
        logError(scope, 'Failed to read the queue branches', { bizId, error: failure });
        return 'error';
    }
    const taking = new Map((masters.data ?? []).map((branch) => [branch.branch_id, branch.masters]));
    const radius = row.walk_in_join_radius_m;
    return {
        enabled: true,
        requires_shift: row.walk_in_requires_shift !== false,
        branches: (branches.data ?? []).filter((branch) => taking.has(branch.id)).map((branch) => ({
            branch_id: branch.id,
            open_staff: taking.get(branch.id) ?? 0,
            needs_location: radius !== null && radius !== undefined && branch.lat !== null && branch.lon !== null,
        })),
    };
}
