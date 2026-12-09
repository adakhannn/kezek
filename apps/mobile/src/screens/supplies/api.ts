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
    SupplySetStatusBody,
    SupplySetStatusResult,
    SupplySettings,
    SupplySettingsBody,
    SupplySuggestResponse,
    SupplyUpdateRoundBody,
    SupplyUrgency,
} from '@shared-client/supplies';

import { apiRequest } from '../../lib/api';
import { STAFF_ID_HEADER } from '../../lib/staffSelectionStorage';
import type { SuppliesEnvelope } from '../../lib/supplies';
import type { SupplyOp, SupplyOpActor } from '../../lib/suppliesOpQueue';
import { ensureCurrentBusiness } from '../manage/currentBusiness';

/**
 * The «Закупки» routes (supplies CONTRACT §3): the master's /api/staff/me/supplies/* as the card named by
 * X-Kezek-Staff-Id, and the manager's /api/dashboard/supplies/* on the current business (made current first,
 * like every management screen). Item routes are the same for both, under their own base.
 */

export type SuppliesActor = SupplyOpActor;

export const suppliesKeys = {
    all: ['supplies'] as const,
    actor: (actor: SuppliesActor) => ['supplies', actor.kind, actor.kind === 'staff' ? actor.staffId : actor.bizId] as const,
    board: (actor: SuppliesActor, branchId: string | null) => [...suppliesKeys.actor(actor), 'board', branchId] as const,
    suggest: (actor: SuppliesActor, branchId: string, query: string) => [...suppliesKeys.actor(actor), 'suggest', branchId, query] as const,
    history: (bizId: string, branchId: string) => ['supplies', 'manager', bizId, 'history', branchId] as const,
    round: (bizId: string, roundId: string) => ['supplies', 'manager', bizId, 'round', roundId] as const,
};

const isObject = (data: unknown): boolean => !!data && typeof data === 'object';

function base(actor: SuppliesActor): string {
    return actor.kind === 'staff' ? '/api/staff/me/supplies' : '/api/dashboard/supplies';
}

async function call<T>(actor: SuppliesActor, path: string, init: RequestInit | undefined, valid: (data: unknown) => boolean): Promise<T> {
    if (actor.kind === 'manager') await ensureCurrentBusiness(actor.bizId);
    const headers = actor.kind === 'staff' ? { [STAFF_ID_HEADER]: actor.staffId } : undefined;
    const response = await apiRequest<SuppliesEnvelope<T>>(`${base(actor)}${path}`, { ...init, ...(headers ? { headers } : {}) });
    if (!response?.ok || response.data === undefined || !valid(response.data)) {
        throw new Error('Unexpected supplies response');
    }
    return response.data;
}

const send = (method: 'POST' | 'PUT' | 'PATCH', body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export function isBoardResponse(data: unknown): data is SupplyBoardResponse {
    const value = data as Partial<SupplyBoardResponse> | null;
    return !!value && typeof value === 'object' && Array.isArray(value.branches) && typeof value.branchId === 'string'
        && !!value.board && !!value.board.round && Array.isArray(value.board.items) && !!value.board.settings;
}

const isItemResult = (data: unknown) => isObject(data) && isObject((data as { item?: unknown }).item);
const isRoundResult = (data: unknown) => isObject(data) && isObject((data as { round?: unknown }).round);

/** No branchId: the server's default (the master's today branch, the manager's first active branch). */
export function fetchSuppliesBoard(actor: SuppliesActor, branchId: string | null): Promise<SupplyBoardResponse> {
    const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return call(actor, query, undefined, isBoardResponse);
}

export function addSupplyItem(actor: SuppliesActor, body: SupplyAddItemBody): Promise<{ item: SupplyItem }> {
    return call(actor, '/items', send('POST', body), isItemResult);
}

export function editSupplyItem(actor: SuppliesActor, itemId: string, body: SupplyEditItemBody): Promise<{ item: SupplyItem }> {
    return call(actor, `/items/${encodeURIComponent(itemId)}`, send('PATCH', body), isItemResult);
}

/** «Тоже нужно»: the user joins the requesters; urgency only goes up. */
export function alsoNeedSupplyItem(actor: SuppliesActor, itemId: string, urgency?: SupplyUrgency): Promise<{ item: SupplyItem }> {
    return call(actor, `/items/${encodeURIComponent(itemId)}/also`, send('POST', urgency ? { urgency } : {}), isItemResult);
}

export function setSupplyItemStatus(actor: SuppliesActor, itemId: string, body: SupplySetStatusBody): Promise<SupplySetStatusResult> {
    return call(actor, `/items/${encodeURIComponent(itemId)}/status`, send('POST', body), isItemResult);
}

/** The sender of the offline queue: one queued mark with its own client op id. */
export function sendSupplyOp(op: SupplyOp): Promise<SupplySetStatusResult> {
    return setSupplyItemStatus(op.actor, op.itemId, { status: op.status, clientOpId: op.opId });
}

export async function suggestSupplyNames(actor: SuppliesActor, branchId: string, query: string): Promise<string[]> {
    const params = `?branchId=${encodeURIComponent(branchId)}&q=${encodeURIComponent(query)}`;
    const data = await call<SupplySuggestResponse>(actor, `/suggest${params}`, undefined,
        (value) => isObject(value) && Array.isArray((value as SupplySuggestResponse).names));
    return data.names.filter((name): name is string => typeof name === 'string');
}

// The manager's round commands (CONTRACT §3, ARCH_REVIEW I8: start / stop / finish name the round seen).

export function updateSupplyRound(bizId: string, body: SupplyUpdateRoundBody): Promise<{ round: SupplyRound }> {
    return call({ kind: 'manager', bizId }, '/round', send('PATCH', body), isRoundResult);
}

export function startSupplyRound(bizId: string, body: SupplyRoundActionBody): Promise<{ round: SupplyRound }> {
    return call({ kind: 'manager', bizId }, '/round/start', send('POST', body), isRoundResult);
}

export function stopSupplyRound(bizId: string, body: SupplyRoundActionBody): Promise<{ round: SupplyRound }> {
    return call({ kind: 'manager', bizId }, '/round/stop', send('POST', body), isRoundResult);
}

export function finishSupplyRound(bizId: string, body: SupplyFinishBody): Promise<SupplyFinishResult> {
    return call({ kind: 'manager', bizId }, '/round/finish', send('POST', body), isRoundResult);
}

export function updateSupplySettings(bizId: string, body: SupplySettingsBody): Promise<{ settings: SupplySettings }> {
    return call({ kind: 'manager', bizId }, '/settings', send('PUT', body), isObject);
}

export function fetchSupplyHistory(bizId: string, branchId: string, before: string | null): Promise<SupplyHistoryResponse> {
    const params = [`branchId=${encodeURIComponent(branchId)}`, before ? `before=${encodeURIComponent(before)}` : null].filter(Boolean).join('&');
    return call({ kind: 'manager', bizId }, `/history?${params}`, undefined,
        (data) => isObject(data) && Array.isArray((data as SupplyHistoryResponse).rounds));
}

export function fetchSupplyRound(bizId: string, roundId: string): Promise<SupplyRoundDetail> {
    return call({ kind: 'manager', bizId }, `/history/${encodeURIComponent(roundId)}`, undefined,
        (data) => isRoundResult(data) && Array.isArray((data as SupplyRoundDetail).items));
}
