import type { DayOffClaimResult, DayOffMasterBoard } from '@shared-client/dayOff';

import { apiRequest } from '../../lib/api';
import type { DayOffEnvelope } from '../../lib/dayOff';
import { STAFF_ID_HEADER } from '../../lib/staffSelectionStorage';

/**
 * The master's day-off routes (day-off CONTRACT §4): GET/POST /api/staff/me/days-off and
 * POST …/[id]/cancel, as the staff card named by X-Kezek-Staff-Id.
 */

export const staffDaysOffKeys = {
    all: ['staff-days-off'] as const,
    board: (staffId: string | null | undefined) => ['staff-days-off', staffId ?? null] as const,
};

function unwrap<T>(response: DayOffEnvelope<T> | undefined, valid: (data: unknown) => boolean): T {
    if (!response?.ok || response.data === undefined || !valid(response.data)) {
        throw new Error('Unexpected day-off response');
    }
    return response.data;
}

/** A board has its window and exactly two weeks of seven days ([W, W+1]). */
export function isMasterBoard(data: unknown): data is DayOffMasterBoard {
    const board = data as Partial<DayOffMasterBoard> | null;
    return !!board && typeof board === 'object' && !!board.window && Array.isArray(board.weeks) && board.weeks.length === 2
        && board.weeks.every((week) => !!week && Array.isArray(week.days));
}

export async function fetchStaffDaysOff(staffId: string): Promise<DayOffMasterBoard> {
    const response = await apiRequest<DayOffEnvelope<DayOffMasterBoard>>('/api/staff/me/days-off', {
        headers: { [STAFF_ID_HEADER]: staffId },
    });
    return unwrap(response, isMasterBoard);
}

export async function pickDayOff(staffId: string, date: string): Promise<DayOffClaimResult> {
    const response = await apiRequest<DayOffEnvelope<DayOffClaimResult>>('/api/staff/me/days-off', {
        method: 'POST',
        headers: { [STAFF_ID_HEADER]: staffId },
        body: JSON.stringify({ date }),
    });
    return unwrap(response, (data) => !!data && typeof data === 'object');
}

export async function cancelDayOff(staffId: string, claimId: string): Promise<{ claimId: string; date: string }> {
    const response = await apiRequest<DayOffEnvelope<{ claimId: string; date: string }>>(
        `/api/staff/me/days-off/${encodeURIComponent(claimId)}/cancel`,
        { method: 'POST', headers: { [STAFF_ID_HEADER]: staffId }, body: JSON.stringify({}) },
    );
    return unwrap(response, (data) => !!data && typeof data === 'object');
}
