import type { DeskDay, DeskOverview } from '@shared-client/reception';

import { apiRequest } from '../../../lib/api';
import { businessCommand } from '../assistant/assistantApi';

/**
 * «Ресепшен» of the owner, the website's /dashboard/reception (docs/RECEPTION_DESK.md). A read names its business or branch and does not make it the
 * current one: the «Бизнес» tab asks too. A command acts on the current business, so it makes this one current first and names it.
 */
const ROUTE = '/api/dashboard/reception';
const GIVE_UP_MS = 15_000;

export type Reception = DeskOverview & { time_zone: string };
type Envelope<T> = { ok?: boolean; data?: T };

export const receptionKeys = {
    overview: (bizId: string) => ['manage', bizId, 'reception'] as const,
    day: (bizId: string, branchId: string, day: string | null) => ['manage-reception-day', bizId, branchId, day ?? 'today'] as const,
};

function dataOf<T>(answer: Envelope<T> | null | undefined): T {
    if (!answer?.ok || answer.data === undefined) throw new Error('The reception was not read');
    return answer.data;
}

/** The tablets, the people and the history. Null: this business has no reception, or the reader is not its owner. */
export async function readReception(bizId: string): Promise<Reception | null> {
    const view = dataOf(await apiRequest<Envelope<Reception | { enabled: false }>>(`${ROUTE}?biz_id=${encodeURIComponent(bizId)}`, { timeoutMs: GIVE_UP_MS }));
    return view.enabled ? view : null;
}

/** One day of one branch. `day`: null is today, as the salon has it. */
export async function readReceptionDay(branchId: string, day: string | null): Promise<DeskDay> {
    const query = `branch_id=${encodeURIComponent(branchId)}${day ? `&day=${day}` : ''}`;
    return dataOf(await apiRequest<Envelope<DeskDay>>(`${ROUTE}/day?${query}`, { timeoutMs: GIVE_UP_MS }));
}

async function command<T>(bizId: string, method: 'PATCH' | 'PUT' | 'POST', path: string, body: object): Promise<T> {
    return dataOf(await businessCommand<Envelope<T>>(bizId, `${ROUTE}${path}`, { method, body: JSON.stringify(body) }));
}

export type DeviceChange = { action: 'disconnect' } | { action: 'unblock' } | { action: 'rename'; name: string };
export const changeDevice = (bizId: string, deviceId: string, change: DeviceChange) => command<{ changed: boolean }>(bizId, 'PATCH', `/devices/${deviceId}`, change);
export const markPeople = (bizId: string, branchId: string, userIds: string[], on: boolean) => command<{ changed: number }>(bizId, 'PUT', '/people', { branch_id: branchId, user_ids: userIds, on });
/** Whether a new tablet is showing this code, and since when. Changes nothing. */
export const checkCode = (bizId: string, code: string) => command<{ created_at: string }>(bizId, 'POST', '/pairing/preview', { code });
export const connectTablet = (bizId: string, code: string, branchId: string, name: string) => command<{ approved: boolean }>(bizId, 'POST', '/pairing/approve', { code, branch_id: branchId, name });
