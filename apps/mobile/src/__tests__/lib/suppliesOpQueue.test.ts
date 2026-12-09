/**
 * The offline queue of «Закупки» marks (supplies SPEC §3, ARCH_REVIEW B4): ordered replay with one client op id
 * per mark, stored on the phone, paused on network / 429 / 503 with Retry-After, dropped on 409 / 403 / 404.
 */
import * as SecureStore from 'expo-secure-store';
import type { SupplyItem } from '@shared-client/supplies';

import {
    classifySupplyOpError,
    clearSupplyOps,
    enqueueSupplyOp,
    flushSupplyOps,
    getSupplyOps,
    loadSupplyOps,
    newClientOpId,
    pendingOpsForBranch,
    queuedStatusByItem,
    resetSupplyOpsForTests,
    SUPPLY_OP_RETRY_MS,
    type SupplyOp,
} from '../../lib/suppliesOpQueue';
import { httpError, supplyItem } from '../screens/suppliesFixtures';

const store = new Map<string, string>();
const manager = { kind: 'manager' as const, bizId: 'biz-1' };

function queue(itemId: string, status: SupplyOp['status'] = 'bought', branchId = 'branch-1') {
    return enqueueSupplyOp({ actor: manager, branchId, itemId, itemName: `Item ${itemId}`, status });
}

const ok = (op: SupplyOp) => Promise.resolve({ item: supplyItem({ id: op.itemId, status: op.status }) as SupplyItem, replayed: false });

beforeEach(async () => {
    store.clear();
    resetSupplyOpsForTests();
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => store.get(key) ?? null);
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key: string, value: string) => { store.set(key, value); });
    (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async (key: string) => { store.delete(key); });
    await loadSupplyOps('user-1');
});

test('client op ids are distinct version 4 UUIDs', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newClientOpId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('marks replay in order, each once, and the queue empties', async () => {
    const first = queue('a', 'bought');
    const second = queue('b', 'not_found');
    const third = queue('a', 'pending');
    const send = jest.fn(ok);

    const result = await flushSupplyOps(send);

    expect(send.mock.calls.map(([op]) => [op.itemId, op.status, op.opId])).toEqual([
        ['a', 'bought', first.opId], ['b', 'not_found', second.opId], ['a', 'pending', third.opId],
    ]);
    expect(result).toMatchObject({ remaining: 0, retryInMs: null, dropped: [] });
    expect(result.sent).toHaveLength(3);
    expect(getSupplyOps()).toEqual([]);
    // A second replay sends nothing again.
    await flushSupplyOps(send);
    expect(send).toHaveBeenCalledTimes(3);
});

test('a network error pauses the replay and the retry reuses the same op id', async () => {
    const op = queue('a');
    const send = jest.fn<Promise<{ item: SupplyItem; replayed: boolean }>, [SupplyOp]>()
        .mockRejectedValueOnce(new Error('Network request failed'))
        .mockImplementation(ok);
    let now = 1_000;

    const paused = await flushSupplyOps(send, () => now);
    expect(paused).toMatchObject({ remaining: 1, retryInMs: SUPPLY_OP_RETRY_MS, sent: [] });

    // Too early: nothing is sent.
    now += 1_000;
    await flushSupplyOps(send, () => now);
    expect(send).toHaveBeenCalledTimes(1);

    now += SUPPLY_OP_RETRY_MS;
    const done = await flushSupplyOps(send, () => now);
    expect(done.remaining).toBe(0);
    expect(send.mock.calls.map(([sent]) => sent.opId)).toEqual([op.opId, op.opId]);
});

test('429 and 503 wait as long as Retry-After says; later marks wait behind them', async () => {
    queue('a');
    queue('b');
    const limited = Object.assign(httpError(429, 'rate_limited'), { response: { headers: { get: (name: string) => (name === 'Retry-After' ? '12' : null) } } });
    const send = jest.fn<Promise<{ item: SupplyItem; replayed: boolean }>, [SupplyOp]>().mockRejectedValueOnce(limited);

    const result = await flushSupplyOps(send, () => 0);

    expect(result).toMatchObject({ remaining: 2, retryInMs: 12_000 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(classifySupplyOpError(httpError(503, 'supply_busy'))).toBe('retry');
    expect(classifySupplyOpError(httpError(503, 'service_unavailable'))).toBe('retry');
    expect(classifySupplyOpError(httpError(500, 'internal'))).toBe('retry');
    expect(classifySupplyOpError(httpError(401, 'unauthorized'))).toBe('retry');
});

test('409, 403 and 404 drop the mark (reported for a toast) and the replay goes on', async () => {
    queue('a');
    queue('b');
    queue('c');
    queue('d');
    const send = jest.fn<Promise<{ item: SupplyItem; replayed: boolean }>, [SupplyOp]>()
        .mockRejectedValueOnce(httpError(409, 'supply_round_done'))
        .mockRejectedValueOnce(httpError(403, 'forbidden'))
        .mockRejectedValueOnce(httpError(404, 'not_found'))
        .mockImplementation(ok);

    const result = await flushSupplyOps(send);

    expect(result.dropped.map(({ op, failure }) => [op.itemId, failure.code])).toEqual([
        ['a', 'supply_round_done'], ['b', 'forbidden'], ['c', 'not_found'],
    ]);
    expect(result.sent.map(({ op }) => op.itemId)).toEqual(['d']);
    expect(result.remaining).toBe(0);
    expect(classifySupplyOpError(httpError(409, 'supply_duplicate'))).toBe('drop');
    expect(classifySupplyOpError(httpError(409, 'supply_not_pending'))).toBe('drop');
});

test('the queue survives a restart of the app and is dropped for another user', async () => {
    const op = queue('a');
    queue('b', 'removed', 'branch-2');
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([...store.keys()].every((key) => /^[\w.-]+$/.test(key))).toBe(true);

    resetSupplyOpsForTests();
    await loadSupplyOps('user-1');
    expect(getSupplyOps().map((item) => item.opId)[0]).toBe(op.opId);
    expect(pendingOpsForBranch(getSupplyOps(), 'branch-1')).toBe(1);
    expect(pendingOpsForBranch(getSupplyOps(), 'branch-2')).toBe(1);
    expect(queuedStatusByItem(getSupplyOps()).get('b')).toBe('removed');

    resetSupplyOpsForTests();
    await loadSupplyOps('user-2');
    expect(getSupplyOps()).toEqual([]);
    await clearSupplyOps();
    expect(store.size).toBe(0);
});

test('a long queue is stored in chunks small enough for the secure store', async () => {
    for (let index = 0; index < 40; index += 1) queue(`item-${index}`);
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (const value of store.values()) expect(value.length).toBeLessThanOrEqual(1800);
    resetSupplyOpsForTests();
    await loadSupplyOps('user-1');
    expect(getSupplyOps()).toHaveLength(40);
});
