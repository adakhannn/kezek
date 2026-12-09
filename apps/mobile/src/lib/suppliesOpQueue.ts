import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import type { SupplyItem, SupplySettableStatus } from '@shared-client/supplies';

import { logDebug, logWarn } from './log';
import { retryAfterMs, suppliesFailure, type SuppliesFailure } from './supplies';

/**
 * The offline queue of «Закупки» status marks (supplies SPEC §3 «Offline», ARCH_REVIEW B4).
 *
 * - Only status marks are queued (bought / not found / removed / back to pending); adds and edits need the
 *   network. Every mark gets its own client op id (a UUID), reused on every retry and replay, so the server
 *   applies it once (`replayed: true` on a repeat).
 * - The queue is stored on the phone (SecureStore, in chunks like the offline bookings cache: the app has no
 *   AsyncStorage module and adding one needs a new native build) and replayed in order.
 * - Replay stops on a network error, 401, 429, 5xx and 503 (honouring Retry-After) and goes on later; it drops
 *   an op on 409 (round done, not pending, duplicate), 403, 404 and 400, and reports it so the screen shows a
 *   toast. Start / stop / finish of a round wait until the queue of that branch is empty.
 */

export type SupplyOpActor = { kind: 'manager'; bizId: string } | { kind: 'staff'; staffId: string };

export type SupplyOp = {
    opId: string;
    itemId: string;
    /** For the toast when the op is dropped. */
    itemName: string;
    status: SupplySettableStatus;
    actor: SupplyOpActor;
    branchId: string;
    queuedAt: number;
};

export type SupplyOpSender = (op: SupplyOp) => Promise<{ item: SupplyItem; replayed: boolean }>;

export type SupplyFlushResult = {
    sent: { op: SupplyOp; item: SupplyItem }[];
    dropped: { op: SupplyOp; failure: SuppliesFailure }[];
    remaining: number;
    /** Wait this long before the next attempt (a transient failure stopped the replay); null when done. */
    retryInMs: number | null;
};

const STORAGE_PREFIX = 'kezek.supplies.ops';
const COUNT_KEY = `${STORAGE_PREFIX}.n`;
const CHUNK_SIZE = 1800;
/** A phone never needs more; the oldest marks go first if a broken network ever piles them up. */
const MAX_OPS = 400;
/** Wait after a failure without a Retry-After. */
export const SUPPLY_OP_RETRY_MS = 5_000;

type QueueState = { userId: string | null; ops: SupplyOp[]; notBefore: number };

let state: QueueState = { userId: null, ops: [], notBefore: 0 };
let loadedFor: string | null | undefined;
let loading: Promise<void> | null = null;
let writing: Promise<void> = Promise.resolve();
let flushing: Promise<SupplyFlushResult> | null = null;
const listeners = new Set<(ops: readonly SupplyOp[]) => void>();

function notify() {
    const ops = state.ops;
    listeners.forEach((listener) => listener(ops));
}

/** A version 4 UUID from the native random source (Crypto.randomUUID is not in every build's mock). */
export function newClientOpId(): string {
    const bytes = new Uint8Array(16);
    Crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function readStored(): Promise<{ userId: string | null; ops: SupplyOp[] } | null> {
    const count = Number(await SecureStore.getItemAsync(COUNT_KEY));
    if (!Number.isInteger(count) || count <= 0) return null;
    const chunks: string[] = [];
    for (let index = 0; index < count; index += 1) {
        const chunk = await SecureStore.getItemAsync(`${STORAGE_PREFIX}.${index}`);
        if (chunk == null) return null;
        chunks.push(chunk);
    }
    const parsed = JSON.parse(chunks.join('')) as { userId?: unknown; ops?: unknown };
    if (!parsed || !Array.isArray(parsed.ops)) return null;
    const ops = parsed.ops.filter((op): op is SupplyOp => !!op && typeof op === 'object'
        && typeof (op as SupplyOp).opId === 'string' && typeof (op as SupplyOp).itemId === 'string'
        && typeof (op as SupplyOp).status === 'string' && !!(op as SupplyOp).actor);
    return { userId: typeof parsed.userId === 'string' ? parsed.userId : null, ops };
}

function persist(): Promise<void> {
    const snapshot = JSON.stringify({ userId: state.userId, ops: state.ops });
    const empty = state.ops.length === 0;
    writing = writing.then(async () => {
        try {
            const previous = Number(await SecureStore.getItemAsync(COUNT_KEY)) || 0;
            const chunks: string[] = [];
            if (!empty) for (let index = 0; index < snapshot.length; index += CHUNK_SIZE) chunks.push(snapshot.slice(index, index + CHUNK_SIZE));
            for (let index = 0; index < chunks.length; index += 1) await SecureStore.setItemAsync(`${STORAGE_PREFIX}.${index}`, chunks[index]);
            if (chunks.length) await SecureStore.setItemAsync(COUNT_KEY, String(chunks.length));
            else await SecureStore.deleteItemAsync(COUNT_KEY);
            for (let index = chunks.length; index < previous; index += 1) await SecureStore.deleteItemAsync(`${STORAGE_PREFIX}.${index}`);
        } catch (error) {
            // The queue in memory still replays while the app runs; only a restart would lose marks.
            logWarn('suppliesOpQueue', 'Failed to save the supplies queue', error);
        }
    });
    return writing;
}

/** Load the stored queue of `userId` once; another user's queue is discarded (a shared phone). */
export function loadSupplyOps(userId: string | null): Promise<void> {
    if (loadedFor === userId && !loading) return Promise.resolve();
    if (loading && loadedFor === userId) return loading;
    loadedFor = userId;
    loading = (async () => {
        try {
            const stored = await readStored();
            if (stored && stored.userId === userId) {
                // Marks queued in memory meanwhile go after the stored ones.
                const known = new Set(stored.ops.map((op) => op.opId));
                state = { userId, ops: [...stored.ops, ...state.ops.filter((op) => !known.has(op.opId))], notBefore: 0 };
            } else {
                const keep = state.userId === userId ? state.ops : [];
                state = { userId, ops: keep, notBefore: 0 };
                if (stored) await persist();
            }
        } catch (error) {
            logWarn('suppliesOpQueue', 'Unreadable supplies queue, starting empty', error);
            state = { userId, ops: state.userId === userId ? state.ops : [], notBefore: 0 };
        } finally {
            loading = null;
        }
        notify();
    })();
    return loading;
}

export function getSupplyOps(): readonly SupplyOp[] {
    return state.ops;
}

export function subscribeSupplyOps(listener: (ops: readonly SupplyOp[]) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Queue a mark (shown on screen at once by the caller) and store it. */
export function enqueueSupplyOp(input: Omit<SupplyOp, 'opId' | 'queuedAt'>): SupplyOp {
    const op: SupplyOp = { ...input, opId: newClientOpId(), queuedAt: Date.now() };
    const ops = [...state.ops, op];
    state = { ...state, ops: ops.length > MAX_OPS ? ops.slice(ops.length - MAX_OPS) : ops };
    void persist();
    notify();
    return op;
}

/** Marks still waiting for the branch: start / stop / finish are blocked while there are any. */
export function pendingOpsForBranch(ops: readonly SupplyOp[], branchId: string): number {
    return ops.filter((op) => op.branchId === branchId).length;
}

/** The status each item shows while its marks wait: the last queued one wins. */
export function queuedStatusByItem(ops: readonly SupplyOp[]): Map<string, SupplySettableStatus> {
    const map = new Map<string, SupplySettableStatus>();
    for (const op of ops) map.set(op.itemId, op.status);
    return map;
}

/**
 * `retry`: the network, the session (401), the limiter (429) or the server (5xx, 503 supply_busy) may let it
 * through later; `drop`: the server refused this mark for good (409, 403, 404, 400 and other 4xx).
 */
export function classifySupplyOpError(error: unknown): 'retry' | 'drop' {
    const { status } = suppliesFailure(error);
    if (status === null) return 'retry';
    if (status === 401 || status === 408 || status === 429 || status >= 500) return 'retry';
    return 'drop';
}

function remove(opId: string) {
    state = { ...state, ops: state.ops.filter((op) => op.opId !== opId) };
    notify();
}

/**
 * Send the queued marks in order with `send`. One replay at a time: a second call while one runs gets the
 * same result. Stops at the first transient failure; dropped marks are returned for a toast.
 */
export function flushSupplyOps(send: SupplyOpSender, now: () => number = Date.now): Promise<SupplyFlushResult> {
    if (flushing) return flushing;
    const run = async (): Promise<SupplyFlushResult> => {
        const result: SupplyFlushResult = { sent: [], dropped: [], remaining: state.ops.length, retryInMs: null };
        try {
            if (loading) await loading;
            if (state.ops.length && now() < state.notBefore) {
                result.retryInMs = state.notBefore - now();
                return result;
            }
            while (state.ops.length) {
                const op = state.ops[0];
                try {
                    const { item } = await send(op);
                    remove(op.opId);
                    result.sent.push({ op, item });
                } catch (error) {
                    if (classifySupplyOpError(error) === 'retry') {
                        const wait = retryAfterMs(error) ?? SUPPLY_OP_RETRY_MS;
                        state = { ...state, notBefore: now() + wait };
                        result.retryInMs = wait;
                        logDebug('suppliesOpQueue', 'Replay paused', { status: suppliesFailure(error).status, wait });
                        break;
                    }
                    remove(op.opId);
                    result.dropped.push({ op, failure: suppliesFailure(error) });
                }
            }
            if (!state.ops.length) state = { ...state, notBefore: 0 };
            return result;
        } finally {
            result.remaining = state.ops.length;
            if (result.sent.length || result.dropped.length) void persist();
        }
    };
    // Cleared after it settles (an early return finishes synchronously, before the assignment).
    const current = run().finally(() => {
        if (flushing === current) flushing = null;
    });
    flushing = current;
    return current;
}

/** Sign-out or tests: forget every queued mark. */
export async function clearSupplyOps(): Promise<void> {
    state = { userId: state.userId, ops: [], notBefore: 0 };
    notify();
    await persist();
}

/** Tests only: a fresh module state without touching storage. */
export function resetSupplyOpsForTests(): void {
    state = { userId: null, ops: [], notBefore: 0 };
    loadedFor = undefined;
    loading = null;
    writing = Promise.resolve();
    flushing = null;
    listeners.clear();
}
