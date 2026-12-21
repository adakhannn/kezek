import * as SecureStore from 'expo-secure-store';

import { getChunkedItem, removeChunkedItem, setChunkedItem } from '../../lib/chunkedSecureStore';
import { logDebug, logError, logWarn } from '../../lib/log';
import type { FinanceData , ShiftItemEdit } from './types';

/**
 * The shift queue and cache are kept per person, business and staff card (audit M6): another master
 * on the same phone neither sees nor blocks nor erases them. Values are chunked (audit M7).
 *
 * Earlier builds kept one queue and one cache per phone under the legacy keys. The legacy queue moves
 * to the keyed one on first read only when every operation in it names the reader as its owner;
 * otherwise it stays untouched and is shown to nobody. The legacy cache is never reused.
 */
const LEGACY_QUEUE_KEY = 'shift_offline_queue';
const LEGACY_CACHE_KEY = 'shift_offline_cache';
const QUEUE_PREFIX = 'kezek.shift.queue.';
const CACHE_PREFIX = 'kezek.shift.cache.';
/** SecureStore cannot list keys: the owners with a stored queue or cache, so sign-out can find them. */
const OWNERS_KEY = 'kezek.shift.owners';

export type ShiftOfflineOperation = {
    type: 'open' | 'close' | 'addItem' | 'updateItem' | 'deleteItem';
    data: unknown;
    timestamp: string;
    owner?: ShiftOwner;
    state?: 'pending' | 'review';
    reason?: string;
    edit?: Pick<ShiftItemEdit, 'item' | 'itemId'>;
};

/** Who a queue belongs to. bizId is absent in operations stored by earlier builds. */
export type ShiftOwner = { userId: string; staffId: string; bizId?: string };

export function ownsOperation(operation: ShiftOfflineOperation, owner: Pick<ShiftOwner, 'userId' | 'staffId'>): boolean {
    return operation.owner?.userId === owner.userId && operation.owner.staffId === owner.staffId;
}

/** SecureStore keys allow only [A-Za-z0-9._-] (KEZEK-MOBILE-3). */
function keyPart(value: string | undefined): string {
    return (value || 'none').replace(/[^\w-]/g, '_');
}

function ownerSuffix(owner: ShiftOwner): string {
    return `${keyPart(owner.userId)}.${keyPart(owner.bizId)}.${keyPart(owner.staffId)}`;
}

export function shiftQueueKey(owner: ShiftOwner): string {
    return `${QUEUE_PREFIX}${ownerSuffix(owner)}`;
}

export function shiftCacheKey(owner: ShiftOwner): string {
    return `${CACHE_PREFIX}${ownerSuffix(owner)}`;
}

function sameOwner(a: ShiftOwner, b: ShiftOwner): boolean {
    return ownerSuffix(a) === ownerSuffix(b);
}

function parseQueue(raw: string): ShiftOfflineOperation[] {
    const queue: unknown = JSON.parse(raw);
    if (!Array.isArray(queue) || queue.some(item => !item || typeof item !== 'object'
        || typeof item.type !== 'string' || typeof item.timestamp !== 'string' || !('data' in item))) {
        throw new Error('Stored shift operations are unreadable; nothing was sent or deleted.');
    }
    return queue;
}

// ---- owners index -------------------------------------------------------------------------------

let ownersLock: Promise<unknown> = Promise.resolve();

/** Index updates are read-modify-write: one at a time. */
function withOwnersLock<T>(work: () => Promise<T>): Promise<T> {
    const run = ownersLock.then(work, work);
    ownersLock = run.catch(() => undefined);
    return run;
}

async function readOwners(): Promise<ShiftOwner[]> {
    const raw = await getChunkedItem(OWNERS_KEY);
    if (!raw) return [];
    try {
        const value: unknown = JSON.parse(raw);
        return Array.isArray(value)
            ? value.filter((item): item is ShiftOwner => !!item && typeof item.userId === 'string' && typeof item.staffId === 'string')
            : [];
    } catch {
        logWarn('ShiftQuickScreen', 'Shift owners index is unreadable');
        return [];
    }
}

function rememberOwner(owner: ShiftOwner): Promise<void> {
    return withOwnersLock(async () => {
        const owners = await readOwners();
        if (owners.some(item => sameOwner(item, owner))) return;
        const { userId, staffId, bizId } = owner;
        await setChunkedItem(OWNERS_KEY, JSON.stringify([...owners, { userId, staffId, bizId }]));
    });
}

function forgetOwners(drop: (owner: ShiftOwner) => boolean): Promise<void> {
    return withOwnersLock(async () => {
        const owners = await readOwners();
        const kept = owners.filter(owner => !drop(owner));
        if (kept.length === owners.length) return;
        if (kept.length) await setChunkedItem(OWNERS_KEY, JSON.stringify(kept));
        else await removeChunkedItem(OWNERS_KEY);
    });
}

// ---- legacy single queue --------------------------------------------------------------------------

/** The legacy queue when it provably belongs to one person (every operation names them), else null. */
async function readLegacyQueueOf(userId: string): Promise<ShiftOfflineOperation[] | null> {
    const raw = await SecureStore.getItemAsync(LEGACY_QUEUE_KEY);
    if (raw == null) return null;
    let queue: ShiftOfflineOperation[];
    try {
        queue = parseQueue(raw);
    } catch {
        // Nobody can be proven to own it: untouched and invisible.
        return null;
    }
    return queue.every(operation => operation.owner?.userId === userId) ? queue : null;
}

// ---- queue ----------------------------------------------------------------------------------------

/** The owner's queue; throws when it is stored but unreadable (never treated as empty). */
export async function getOfflineQueue(owner: ShiftOwner): Promise<ShiftOfflineOperation[]> {
    const raw = await getChunkedItem(shiftQueueKey(owner));
    if (raw != null) return parseQueue(raw);

    const legacy = await readLegacyQueueOf(owner.userId);
    if (!legacy) return [];
    if (legacy.length === 0) {
        await SecureStore.deleteItemAsync(LEGACY_QUEUE_KEY);
        return [];
    }
    // The whole queue is this person's: this card's operations move now, another card's move when
    // that card reads them.
    const mine = legacy.filter(operation => ownsOperation(operation, owner));
    if (!mine.length) return [];
    const rest = legacy.filter(operation => !ownsOperation(operation, owner));
    await saveOfflineQueue(owner, mine);
    if (rest.length) await SecureStore.setItemAsync(LEGACY_QUEUE_KEY, JSON.stringify(rest));
    else await SecureStore.deleteItemAsync(LEGACY_QUEUE_KEY);
    logDebug('ShiftQuickScreen', 'Moved the legacy offline queue to its owner', { count: mine.length });
    return mine;
}

export async function saveOfflineQueue(owner: ShiftOwner, queue: ShiftOfflineOperation[]) {
    try {
        if (queue.length === 0) {
            await removeChunkedItem(shiftQueueKey(owner));
            return;
        }
        // Indexed first: a queue on the phone is always findable by sign-out.
        await rememberOwner(owner);
        await setChunkedItem(shiftQueueKey(owner), JSON.stringify(queue));
    } catch (error) {
        logError('ShiftQuickScreen', 'Failed to save offline queue', error);
        throw error;
    }
}

function compactQueue(
    queue: ShiftOfflineOperation[],
    operation: ShiftOfflineOperation,
): ShiftOfflineOperation[] {
    const previous = queue.at(-1);
    if (
        previous?.type === operation.type &&
        JSON.stringify(previous.data) === JSON.stringify(operation.data) &&
        JSON.stringify(previous.owner) === JSON.stringify(operation.owner) &&
        previous.state === operation.state
    ) {
        return queue;
    }

    // Different snapshots are separate commands. Compacting them silently loses drafts
    // and can substitute a different revision or owner for a command already sent.
    return [...queue, operation];
}

export async function addToOfflineQueue(owner: ShiftOwner, operation: ShiftOfflineOperation) {
    try {
        const queue = await getOfflineQueue(owner);
        await saveOfflineQueue(owner, compactQueue(queue, operation));
        logDebug('ShiftQuickScreen', 'Added to offline queue', { type: operation.type });
    } catch (error) {
        logError('ShiftQuickScreen', 'Failed to add to offline queue', error);
        throw error;
    }
}

export async function clearOfflineQueue(owner: ShiftOwner) {
    await saveOfflineQueue(owner, []);
}

/**
 * Every unsent operation of one person on this phone, all their staff cards together (sign-out count,
 * switching cards, «Финансы» off). Throws when one of their queues is unreadable.
 */
export async function listQueuedOperations(userId: string): Promise<ShiftOfflineOperation[]> {
    const owners = (await readOwners()).filter(owner => owner.userId === userId);
    const operations: ShiftOfflineOperation[] = [];
    for (const owner of owners) {
        const raw = await getChunkedItem(shiftQueueKey(owner));
        if (raw != null) operations.push(...parseQueue(raw));
    }
    operations.push(...((await readLegacyQueueOf(userId)) ?? []));
    return operations;
}

// ---- cache ----------------------------------------------------------------------------------------

export async function saveShiftCache(data: FinanceData, owner: ShiftOwner) {
    try {
        await rememberOwner(owner);
        await setChunkedItem(shiftCacheKey(owner), JSON.stringify({ owner, data }));
        await SecureStore.deleteItemAsync(LEGACY_CACHE_KEY);
    } catch (error) {
        logError('ShiftQuickScreen', 'Failed to save shift cache', error);
    }
}

export async function getShiftCache(owner: ShiftOwner): Promise<FinanceData | null> {
    try {
        const cached = await getChunkedItem(shiftCacheKey(owner));
        const value = cached ? JSON.parse(cached) : null;
        return value?.owner?.userId === owner.userId && value.owner.staffId === owner.staffId
            && value.data?.today ? value.data : null;
    } catch {
        return null;
    }
}

// ---- clean-up -------------------------------------------------------------------------------------

/**
 * Sign-out button: the person's queues and caches, after the confirmation named the unsent changes.
 * Another person's queue on the phone stays. Without a known person only the caches go.
 */
export async function clearShiftOfflineData(userId?: string): Promise<void> {
    if (!userId) {
        await clearShiftCache();
        return;
    }
    const owners = (await readOwners()).filter(owner => owner.userId === userId);
    for (const owner of owners) {
        await removeChunkedItem(shiftQueueKey(owner));
        await removeChunkedItem(shiftCacheKey(owner));
    }
    await forgetOwners(owner => owner.userId === userId);
    if (await readLegacyQueueOf(userId)) await SecureStore.deleteItemAsync(LEGACY_QUEUE_KEY);
    await SecureStore.deleteItemAsync(LEGACY_CACHE_KEY);
}

/** The cached finances of everyone on the phone; the queues of unsent operations stay (R25-05). */
export async function clearShiftCache(): Promise<void> {
    for (const owner of await readOwners()) {
        await removeChunkedItem(shiftCacheKey(owner));
    }
    await SecureStore.deleteItemAsync(LEGACY_CACHE_KEY);
}
