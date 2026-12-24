import { AHEAD_UNKNOWN, DAY_AHEAD_TIMEOUT_MS, parseStaffDayAhead, type StaffDayAhead } from '@shared-client/queueBoard';

import { staffSelectionHeaders } from '@/lib/staffSelection';

/**
 * Who is still ahead of the master whose shift is being closed: the places in the live queue end with it, the bookings by time stay
 * (docs/WALK_IN_QUEUE.md §4.8). Asked at that moment: the page may be open since the morning. `staffId`: the owner closes the shift of a
 * master; without it the master closes the own one. When it cannot be read, the question says so.
 */
export async function readDayAhead(staffId: string | undefined, selectedStaffId: string | null): Promise<StaffDayAhead> {
    try {
        const response = staffId
            ? await fetch(`/api/dashboard/queue/staff/${encodeURIComponent(staffId)}`, { cache: 'no-store', signal: AbortSignal.timeout(DAY_AHEAD_TIMEOUT_MS) })
            : await fetch('/api/staff/queue', { headers: staffSelectionHeaders(selectedStaffId), cache: 'no-store', signal: AbortSignal.timeout(DAY_AHEAD_TIMEOUT_MS) });
        if (!response.ok) return AHEAD_UNKNOWN;
        const { data } = await response.json() as { data?: { staff?: Array<{ ahead?: unknown }> } };
        return parseStaffDayAhead(staffId ? data : data?.staff?.[0]?.ahead);
    } catch {
        return AHEAD_UNKNOWN;
    }
}
