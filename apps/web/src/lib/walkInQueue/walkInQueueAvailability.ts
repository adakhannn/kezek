import { closureOn } from '@shared-client/branchClosures';
import { formatInTimeZone } from 'date-fns-tz';

import { logError } from '@/lib/log';
import { readClosuresAhead } from '@/lib/scheduling/branchClosuresPublic';
import { readSectionRows, sectionOff } from '@/lib/sections/businessSections';
import type { getServiceClient } from '@/lib/supabaseService';

type Admin = ReturnType<typeof getServiceClient>;

export type QueueAvailabilityBranch = {
    branch_id: string;
    /** Masters with an open shift in this branch today (the day of the business). */
    open_staff: number;
    /** The branch has coordinates and the business a radius: the join asks for the phone's position. */
    needs_location: boolean;
};

export type QueueAvailability = {
    /** The business lets clients queue themselves (walk_in_queue_mode = 'clients'). */
    enabled: boolean;
    requires_shift: boolean;
    branches: QueueAvailabilityBranch[];
};

const OFF: QueueAvailability = { enabled: false, requires_shift: false, branches: [] };

/**
 * Whether a salon page shows «Живая очередь» (docs/WALK_IN_QUEUE.md §11): only the mode, the shift rule and,
 * per active branch, how many masters opened a shift today. Nothing about clients or tickets; the preview
 * and the join answer the real question for one master. Not found when the business is not approved.
 */
export async function readQueueAvailability(admin: Admin, bizId: string, scope: string): Promise<QueueAvailability | null | 'error'> {
    const business = await admin
        .from('businesses')
        .select('id,tz,is_approved,walk_in_queue_mode,walk_in_requires_shift,walk_in_join_radius_m')
        .eq('id', bizId)
        .maybeSingle();
    if (business.error) {
        logError(scope, 'Failed to read the queue settings', { bizId, error: business.error });
        return 'error';
    }
    const row = business.data;
    if (!row || row.is_approved !== true) return null;
    if (row.walk_in_queue_mode !== 'clients') return OFF;

    const tz = typeof row.tz === 'string' && row.tz.trim() ? row.tz.trim() : 'Asia/Bishkek';
    let day: string;
    try {
        day = formatInTimeZone(new Date(), tz, 'yyyy-MM-dd');
    } catch {
        day = formatInTimeZone(new Date(), 'Asia/Bishkek', 'yyyy-MM-dd');
    }
    const [branches, shifts, sections] = await Promise.all([
        admin.from('branches').select('id,lat,lon').eq('biz_id', bizId).eq('is_active', true),
        admin.from('staff_shifts').select('branch_id,staff_id').eq('biz_id', bizId).eq('shift_date', day).eq('status', 'open'),
        readSectionRows(admin, bizId),
    ]);
    if (branches.error || shifts.error) {
        logError(scope, 'Failed to read the queue branches', { bizId, error: branches.error ?? shifts.error });
        return 'error';
    }
    const open = new Map<string, Set<string>>();
    for (const shift of (shifts.data ?? []) as Array<{ branch_id: string | null; staff_id: string | null }>) {
        if (!shift.branch_id || !shift.staff_id) continue;
        const staff = open.get(shift.branch_id) ?? new Set<string>();
        staff.add(shift.staff_id);
        open.set(shift.branch_id, staff);
    }
    const active = (branches.data ?? []) as Array<{ id: string; lat: number | null; lon: number | null }>;
    // A shift opened before the branch was closed for today: nobody takes a ticket there (walk_in_evaluate refuses it too).
    const closures = await readClosuresAhead(admin, active.map((branch) => branch.id), day);
    const radius = row.walk_in_join_radius_m;
    return {
        enabled: true,
        // No shifts exist while the owner keeps «Финансы» off; private.walk_in_evaluate skips the rule then too.
        requires_shift: row.walk_in_requires_shift !== false && !sectionOff(sections, 'finance'),
        branches: active.filter((branch) => !closureOn(closures[branch.id], day)).map((branch) => ({
            branch_id: branch.id,
            open_staff: open.get(branch.id)?.size ?? 0,
            needs_location: radius !== null && radius !== undefined && branch.lat !== null && branch.lon !== null,
        })),
    };
}

