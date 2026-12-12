import type { MobileI18nKey } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { getApiErrorStatus } from '../../../lib/errors';
import type { ClientKind } from './clientsData';

/*
 * Client card step 3 (STEP3_CONTRACT): merged cards («Склеенные карточки», «Разъединить»), «Возможно, тот же
 * клиент» with «Склеить», guest data deletion, and the reception's «Из базы» lookup over the business's clients.
 * Every call is a POST with a JSON body: a guest's key is a phone number and never goes into a URL or a log.
 */

export type MergedCard = { key: string; kind: ClientKind; maskedPhone: string | null; mergedAt: string | null; mergedByName: string | null };
export type MergeSuggestion = { key: string; kind: ClientKind; name: string | null; maskedPhone: string | null; visits: number; lastVisitAt: string | null };
export type GuestDataDeleted = { bookings: number; reviews: number; queue: number; notes: number };
export type LookupClient = {
    /** A stable row id: the card key, or «new:<account>» for a platform account that is not a client yet. */
    id: string;
    /** The card key; null for a platform account that is not a client of this business (no card). */
    key: string | null;
    /** false: a platform account found by the exact confirmed phone / e-mail typed, not a client yet. */
    isClient: boolean;
    kind: ClientKind;
    name: string | null;
    phone: string | null;
    email: string | null;
    visits: number;
    lastVisitAt: string | null;
    /** The platform account behind the client (kind «account»); null for a guest. */
    accountId: string | null;
};

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const kindOf = (value: unknown): ClientKind => (value === 'guest' ? 'guest' : 'account');
function num(value: unknown): number {
    const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
    return Number.isFinite(parsed) ? parsed : 0;
}
function payload(raw: unknown): Json {
    if (!isRecord(raw)) return {};
    return isRecord(raw.data) ? raw.data : raw;
}

export function parseMergedCards(value: unknown): MergedCard[] {
    return list(value).filter(isRecord).flatMap((item): MergedCard[] => {
        const key = str(item.key);
        return key ? [{ key, kind: kindOf(item.kind), maskedPhone: str(item.maskedPhone), mergedAt: str(item.mergedAt), mergedByName: str(item.mergedByName) }] : [];
    });
}

export function parseMergeSuggestions(value: unknown): MergeSuggestion[] {
    return list(value).filter(isRecord).flatMap((item): MergeSuggestion[] => {
        const key = str(item.key);
        return key ? [{ key, kind: kindOf(item.kind), name: str(item.name), maskedPhone: str(item.maskedPhone), visits: num(item.visits), lastVisitAt: str(item.lastVisitAt) }] : [];
    });
}

export function parseLookup(raw: unknown): LookupClient[] {
    const seen = new Set<string>();
    return list(payload(raw).items).filter(isRecord).flatMap((item): LookupClient[] => {
        const key = str(item.key);
        // An older server sends no isClient: every item with a key was a client.
        const isClient = key !== null && item.isClient !== false;
        const kind = isClient ? kindOf(item.kind) : 'account';
        const accountId = str(item.accountId) ?? (key?.startsWith('a:') ? key.slice(2) : null);
        // A guest needs its card key; an account result the desk cannot book (no account id) is useless here.
        if (kind === 'guest' && !key) return [];
        if (kind === 'account' && !accountId) return [];
        const id = isClient && key ? key : `new:${accountId}`;
        if (seen.has(id)) return [];
        seen.add(id);
        return [{
            id,
            key: isClient ? key : null,
            isClient,
            kind,
            name: str(item.name),
            phone: str(item.phone),
            email: str(item.email),
            visits: num(item.visits),
            lastVisitAt: str(item.lastVisitAt),
            accountId: kind === 'account' ? accountId : null,
        }];
    });
}

/**
 * Which way a «Склеить» goes (decision 2: the guest goes into the other card; two accounts never merge).
 * Two guests: the suggested card goes into the card that is open, so the user stays where they are.
 * null: the pair cannot be merged.
 */
export function mergeDirection(current: { key: string; kind: ClientKind }, other: { key: string; kind: ClientKind }): { sourceKey: string; targetKey: string } | null {
    if (current.key === other.key) return null;
    if (current.kind === 'account' && other.kind === 'account') return null;
    if (current.kind === 'guest' && other.kind === 'account') return { sourceKey: current.key, targetKey: other.key };
    return { sourceKey: other.key, targetKey: current.key };
}

/** The last 4 digits of a phone (what the deletion asks to type); null without 4 digits. */
export function phoneLast4(phone: string | null | undefined): string | null {
    const digits = (phone ?? '').replace(/\D/g, '');
    return digits.length >= 4 ? digits.slice(-4) : null;
}

async function post(endpoint: string, body: Json): Promise<unknown> {
    return apiRequest<unknown>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
    });
}

/** Merges the guest card `sourceKey` into `targetKey`; resolves with the root card's key. */
export async function mergeClientCards(input: { bizId: string; sourceKey: string; targetKey: string }): Promise<string> {
    const raw = await post('/api/dashboard/clients/merge', { bizId: input.bizId, sourceKey: input.sourceKey, targetKey: input.targetKey });
    return str(payload(raw).rootKey) ?? input.targetKey;
}

/** Splits a merged card (`key` is the merged source) off its root again; resolves with the root's key (null from an older server). */
export async function unmergeClientCard(input: { bizId: string; key: string }): Promise<string | null> {
    const raw = await post('/api/dashboard/clients/unmerge', { bizId: input.bizId, key: input.key });
    return str(payload(raw).rootKey);
}

export async function deleteGuestData(input: { bizId: string; key: string; confirmLast4: string }): Promise<GuestDataDeleted> {
    const body = payload(await post('/api/dashboard/clients/delete-guest-data', { bizId: input.bizId, key: input.key, confirmLast4: input.confirmLast4 }));
    return { bookings: num(body.bookings), reviews: num(body.reviews), queue: num(body.queue), notes: num(body.notes) };
}

export const LOOKUP_MIN_LENGTH = 2;
export const LOOKUP_MAX_LENGTH = 100;

/** «Из базы» of the reception: the business's clients first, then a platform account by a complete phone / e-mail. */
export async function lookupClients(bizId: string, q: string, signal?: AbortSignal): Promise<LookupClient[]> {
    const text = q.trim().slice(0, LOOKUP_MAX_LENGTH);
    if (text.length < LOOKUP_MIN_LENGTH) return [];
    const raw = await apiRequest<unknown>('/api/dashboard/clients/lookup', {
        method: 'POST',
        body: JSON.stringify({ bizId, q: text }),
        headers: { 'Content-Type': 'application/json' },
        signal,
    });
    if (isRecord(raw) && raw.ok === false) throw new Error('LOOKUP_FAILED');
    return parseLookup(raw);
}

// ---------------------------------------------------------------------------------------------
// Failures (error envelope of step 2: the SQL code in `code` and `details.code`, 409 for a merge state)
// ---------------------------------------------------------------------------------------------

export type MergeInvalidReason = 'same_card' | 'account_pair' | 'source_merged' | 'source_has_children' | 'target_merged' | 'not_found';
const REASONS: readonly MergeInvalidReason[] = ['same_card', 'account_pair', 'source_merged', 'source_has_children', 'target_merged', 'not_found'];

export type CardActionFailure =
    | { kind: 'invalid'; reason: MergeInvalidReason | null }
    | { kind: 'forbidden' | 'notGuest' | 'hasUpcoming' | 'confirmMismatch' | 'notFound' | 'network' | 'failed' };

function errorCodes(error: unknown): string {
    if (!isRecord(error)) return '';
    const details = isRecord(error.details) ? error.details : {};
    const nested = isRecord(details.details) ? details.details : {};
    return [error.code, details.error, details.code, details.message, details.reason, nested.code, nested.reason]
        .filter((value): value is string => typeof value === 'string')
        .join(' ');
}

export function cardActionFailure(error: unknown): CardActionFailure {
    const status = getApiErrorStatus(error);
    const codes = errorCodes(error);
    // The deletion's own codes first: some of them come as 409 too.
    if (/CLIENT_DELETE_HAS_UPCOMING/.test(codes)) return { kind: 'hasUpcoming' };
    if (/CLIENT_DELETE_NOT_GUEST/.test(codes)) return { kind: 'notGuest' };
    if (/CLIENT_DELETE_CONFIRM_MISMATCH|CONFIRM/.test(codes)) return { kind: 'confirmMismatch' };
    if (status === 409 || /CLIENT_MERGE_INVALID/.test(codes)) {
        return { kind: 'invalid', reason: REASONS.find((reason) => codes.includes(reason)) ?? null };
    }
    if (status === 403 || /FORBIDDEN/.test(codes)) return { kind: 'forbidden' };
    if (status === 404 || /NOT_FOUND/.test(codes)) return { kind: 'notFound' };
    if (status === undefined) return { kind: 'network' };
    return { kind: 'failed' };
}

const REASON_TEXT: Record<MergeInvalidReason, MobileI18nKey> = {
    same_card: 'clientCard.merge.error.sameCard',
    account_pair: 'clientCard.merge.error.accountPair',
    source_merged: 'clientCard.merge.error.sourceMerged',
    source_has_children: 'clientCard.merge.error.sourceHasChildren',
    target_merged: 'clientCard.merge.error.targetMerged',
    not_found: 'clientCard.merge.error.notFound',
};

/** The text of a failed merge / unmerge. */
export function mergeFailureText(failure: CardActionFailure): MobileI18nKey {
    switch (failure.kind) {
        case 'invalid': return failure.reason ? REASON_TEXT[failure.reason] : 'clientCard.merge.error.invalid';
        case 'forbidden': return 'clientCard.merge.error.forbidden';
        case 'notFound': return 'clientCard.merge.error.notFound';
        case 'network': return 'clientCard.action.error.network';
        default: return 'clientCard.merge.error.failed';
    }
}

/** The text of a failed guest data deletion (a 400 with the typed digits is a mismatch). */
export function deleteFailureText(failure: CardActionFailure, status?: number): MobileI18nKey {
    switch (failure.kind) {
        case 'notGuest': return 'clientCard.deleteData.error.notGuest';
        case 'hasUpcoming': return 'clientCard.deleteData.error.hasUpcoming';
        case 'confirmMismatch': return 'clientCard.deleteData.error.mismatch';
        case 'forbidden': return 'clientCard.deleteData.error.forbidden';
        case 'notFound': return 'clientCard.deleteData.error.notFound';
        case 'network': return 'clientCard.action.error.network';
        default: return status === 400 || status === 422 ? 'clientCard.deleteData.error.mismatch' : 'clientCard.deleteData.error.failed';
    }
}
