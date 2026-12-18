import { readTimeOffRequestList, type TimeOffRequestList } from '@shared-client/timeOffRequests';

import { apiRequest } from '../../lib/api';
import { STAFF_ID_HEADER } from '../../lib/staffSelectionStorage';

/**
 * «Попросить выходной» (schedule step 9): GET/POST /api/staff/me/time-off-requests and POST …/[id]/cancel, as the staff card named
 * by X-Kezek-Staff-Id. The owner answers in «График»; the answer comes as a push.
 */

type Envelope<T> = { ok?: boolean; data?: T; message?: string; error?: string };

export const staffTimeOffRequestKeys = {
    all: ['staff-time-off-requests'] as const,
    list: (staffId: string | null | undefined) => ['staff-time-off-requests', staffId ?? null] as const,
};

function unwrap<T>(response: Envelope<T> | undefined): T {
    if (!response?.ok) throw new Error(response?.message || 'Unexpected time-off request response');
    return response.data as T;
}

/** null while the server has no such feature (503) or answers what this build cannot read: the block hides itself. */
export async function fetchMyTimeOffRequests(staffId: string): Promise<TimeOffRequestList | null> {
    try {
        return readTimeOffRequestList(unwrap(await apiRequest<Envelope<unknown>>('/api/staff/me/time-off-requests', {
            headers: { [STAFF_ID_HEADER]: staffId },
        })));
    } catch (error) {
        if ((error as { status?: unknown } | null)?.status === 503) return null;
        throw error;
    }
}

export async function askTimeOff(staffId: string, body: { from: string; to: string; comment: string | null }): Promise<void> {
    unwrap(await apiRequest<Envelope<unknown>>('/api/staff/me/time-off-requests', {
        method: 'POST',
        headers: { [STAFF_ID_HEADER]: staffId, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    }));
}

export async function withdrawTimeOff(staffId: string, requestId: string): Promise<void> {
    unwrap(await apiRequest<Envelope<unknown>>(`/api/staff/me/time-off-requests/${encodeURIComponent(requestId)}/cancel`, {
        method: 'POST',
        headers: { [STAFF_ID_HEADER]: staffId, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
    }));
}
