import type {
    SupplyAddItemBody,
    SupplyBoardResponse,
    SupplyEditItemBody,
    SupplyFinishBody,
    SupplyFinishResult,
    SupplyHistoryResponse,
    SupplyItem,
    SupplyRound,
    SupplyRoundActionBody,
    SupplyRoundDetail,
    SupplySetStatusResult,
    SupplySettableStatus,
    SupplySettings,
    SupplySettingsBody,
    SupplySuggestResponse,
    SupplyUpdateRoundBody,
    SupplyUrgency,
} from '@shared-client/supplies';

import { bizHeaders } from '@/lib/requestedBusinessHeader';
import { staffSelectionHeaders } from '@/lib/staffSelection';
import { jsonInit, suppliesFetch, type SuppliesApiResult } from '@/lib/supplies/suppliesView';

/**
 * The site's calls of the «Закупки» routes (supplies CONTRACT §3): the manager's /api/dashboard/supplies/* on
 * the current business (session cookie), and the master's /api/staff/me/supplies/* as the staff card chosen
 * in the cabinet (X-Kezek-Staff-Id). Every call returns the `{ ok, data }` answer; nothing throws.
 */

export type SuppliesActor = { kind: 'manager' } | { kind: 'staff'; staffId: string | null };

export const MANAGER_SUPPLIES: SuppliesActor = { kind: 'manager' };

function base(actor: SuppliesActor): string {
    return actor.kind === 'staff' ? '/api/staff/me/supplies' : '/api/dashboard/supplies';
}

function headers(actor: SuppliesActor): Record<string, string> {
    return actor.kind === 'staff' ? staffSelectionHeaders(actor.staffId) : {};
}

function read<T>(actor: SuppliesActor, path: string): Promise<SuppliesApiResult<T>> {
    const extra = headers(actor);
    return suppliesFetch<T>(`${base(actor)}${path}`, Object.keys(extra).length ? { headers: extra } : undefined);
}

function write<T>(actor: SuppliesActor, method: 'POST' | 'PUT' | 'PATCH', path: string, body: unknown): Promise<SuppliesApiResult<T>> {
    return suppliesFetch<T>(`${base(actor)}${path}`, jsonInit(method, body, headers(actor)));
}

/** A random id of one status mark: a retried mark is then applied once (CONTRACT §3 clientOpId). */
export function newClientOpId(): string {
    const crypto = globalThis.crypto as Crypto | undefined;
    if (crypto?.randomUUID) return crypto.randomUUID();
    return `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function fetchSuppliesBoard(actor: SuppliesActor, branchId: string | null) {
    return read<SupplyBoardResponse>(actor, branchId ? `?branchId=${encodeURIComponent(branchId)}` : '');
}

export function addSupplyItem(actor: SuppliesActor, body: SupplyAddItemBody) {
    return write<{ item: SupplyItem }>(actor, 'POST', '/items', body);
}

export function editSupplyItem(actor: SuppliesActor, itemId: string, body: SupplyEditItemBody) {
    return write<{ item: SupplyItem }>(actor, 'PATCH', `/items/${encodeURIComponent(itemId)}`, body);
}

export function setSupplyItemStatus(actor: SuppliesActor, itemId: string, status: SupplySettableStatus, clientOpId = newClientOpId()) {
    return write<SupplySetStatusResult>(actor, 'POST', `/items/${encodeURIComponent(itemId)}/status`, { status, clientOpId });
}

export function alsoNeedSupplyItem(actor: SuppliesActor, itemId: string, urgency?: SupplyUrgency) {
    return write<{ item: SupplyItem }>(actor, 'POST', `/items/${encodeURIComponent(itemId)}/also`, urgency && urgency !== 'none' ? { urgency } : {});
}

export async function suggestSupplyNames(actor: SuppliesActor, branchId: string, query: string): Promise<string[]> {
    const params = new URLSearchParams({ branchId, q: query });
    const result = await read<SupplySuggestResponse>(actor, `/suggest?${params}`);
    return result.ok && Array.isArray(result.data?.names) ? result.data.names : [];
}

export function updateSupplyRound(body: SupplyUpdateRoundBody) {
    return write<{ round: SupplyRound }>(MANAGER_SUPPLIES, 'PATCH', '/round', body);
}

export function startSupplyRound(body: SupplyRoundActionBody) {
    return write<{ round: SupplyRound }>(MANAGER_SUPPLIES, 'POST', '/round/start', body);
}

export function stopSupplyRound(body: SupplyRoundActionBody) {
    return write<{ round: SupplyRound }>(MANAGER_SUPPLIES, 'POST', '/round/stop', body);
}

export function finishSupplyRound(body: SupplyFinishBody) {
    return write<SupplyFinishResult>(MANAGER_SUPPLIES, 'POST', '/round/finish', body);
}

export function updateSupplySettings(body: SupplySettingsBody, bizId: string | null) {
    return suppliesFetch<{ settings: SupplySettings }>(`${base(MANAGER_SUPPLIES)}/settings`, jsonInit('PUT', body, bizHeaders(bizId)));
}

/** One page (20) of finished purchases of a branch; `before` = finishedAt of the oldest round shown. */
export function fetchSupplyHistory(branchId: string, before: string | null) {
    const params = new URLSearchParams({ branchId });
    if (before) params.set('before', before);
    return read<SupplyHistoryResponse>(MANAGER_SUPPLIES, `/history?${params}`);
}

export function fetchSupplyRound(roundId: string) {
    return read<SupplyRoundDetail>(MANAGER_SUPPLIES, `/history/${encodeURIComponent(roundId)}`);
}
