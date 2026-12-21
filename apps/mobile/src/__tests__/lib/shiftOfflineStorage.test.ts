import * as SecureStore from 'expo-secure-store';

import {
    addToOfflineQueue,
    clearShiftCache,
    clearShiftOfflineData,
    getOfflineQueue,
    getShiftCache,
    listQueuedOperations,
    saveOfflineQueue,
    saveShiftCache,
    shiftCacheKey,
    shiftQueueKey,
} from '../../screens/shiftQuick/offlineStorage';
import type { ShiftOfflineOperation } from '../../screens/shiftQuick/offlineStorage';
import type { FinanceData } from '../../screens/shiftQuick/types';

const storage = new Map<string, string>();
const ownerA = { userId: 'user-a', bizId: 'biz-1', staffId: 'staff-a' };
const ownerB = { userId: 'user-b', bizId: 'biz-1', staffId: 'staff-b' };

function op(owner: { userId: string; staffId: string } | undefined, timestamp: string, extra: Partial<ShiftOfflineOperation> = {}): ShiftOfflineOperation {
    return { type: 'addItem', data: { expectedShiftId: 'shift', expectedRevision: 3, items: [] }, timestamp,
        ...(owner ? { owner } : {}), ...extra };
}

beforeEach(() => {
    storage.clear();
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => storage.get(key) ?? null);
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key: string, value: string) => {
        storage.set(key, value);
    });
    (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async (key: string) => {
        storage.delete(key);
    });
});

afterEach(() => {
    (SecureStore.getItemAsync as jest.Mock).mockReset();
    (SecureStore.setItemAsync as jest.Mock).mockReset();
    (SecureStore.deleteItemAsync as jest.Mock).mockReset();
});

describe('shift offline queue compaction', () => {
    test('preserves different commands instead of silently replacing their snapshots', async () => {
        await addToOfflineQueue(ownerA, { type: 'addItem', data: { items: [{ clientName: 'First' }] }, timestamp: '2026-06-09T10:00:00.000Z' });
        await addToOfflineQueue(ownerA, { type: 'updateItem', data: { items: [{ clientName: 'Corrected' }] }, timestamp: '2026-06-09T10:01:00.000Z' });

        expect(await getOfflineQueue(ownerA)).toEqual([
            expect.objectContaining({ type: 'addItem', data: { items: [{ clientName: 'First' }] } }),
            expect.objectContaining({ type: 'updateItem', data: { items: [{ clientName: 'Corrected' }] } }),
        ]);
    });

    test('does not merge identical payloads with different owners', async () => {
        await addToOfflineQueue(ownerA, op(ownerA, 't1'));
        await addToOfflineQueue(ownerA, op({ userId: 'user-a', staffId: 'other' }, 't2'));
        expect(await getOfflineQueue(ownerA)).toHaveLength(2);
    });

    test('does not treat unreadable or malformed queues as empty', async () => {
        storage.set(shiftQueueKey(ownerA), '{invalid');
        await expect(getOfflineQueue(ownerA)).rejects.toThrow();
        storage.set(shiftQueueKey(ownerA), '{}');
        await expect(getOfflineQueue(ownerA)).rejects.toThrow();
        expect(storage.get(shiftQueueKey(ownerA))).toBe('{}');
        (SecureStore.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error('storage unavailable'));
        await expect(getOfflineQueue(ownerA)).rejects.toThrow('storage unavailable');
    });

    test('does not duplicate an identical adjacent shift action', async () => {
        const operation = { type: 'open' as const, data: {}, timestamp: '2026-06-09T10:00:00.000Z' };
        await addToOfflineQueue(ownerA, operation);
        await addToOfflineQueue(ownerA, { ...operation, timestamp: '2026-06-09T10:00:05.000Z' });
        expect(await getOfflineQueue(ownerA)).toHaveLength(1);
    });

    test('does not compact item snapshots across a close/open boundary', async () => {
        await addToOfflineQueue(ownerA, { type: 'addItem', data: { items: [{ clientName: 'Day one' }] }, timestamp: 'a' });
        await addToOfflineQueue(ownerA, { type: 'close', data: { items: [{ clientName: 'Day one' }] }, timestamp: 'b' });
        await addToOfflineQueue(ownerA, { type: 'addItem', data: { items: [{ clientName: 'Day two' }] }, timestamp: 'c' });
        expect((await getOfflineQueue(ownerA)).map((item) => item.type)).toEqual(['addItem', 'close', 'addItem']);
    });
});

describe('a queue per person, business and staff card (audit M6)', () => {
    test('two masters on one phone neither see nor clear each other\'s queue', async () => {
        await saveOfflineQueue(ownerA, [op(ownerA, 'a1')]);
        await saveOfflineQueue(ownerB, [op(ownerB, 'b1')]);

        expect(await getOfflineQueue(ownerA)).toEqual([op(ownerA, 'a1')]);
        expect(await getOfflineQueue(ownerB)).toEqual([op(ownerB, 'b1')]);
        expect(await getOfflineQueue({ ...ownerA, staffId: 'staff-other' })).toEqual([]);
        expect(await getOfflineQueue({ ...ownerA, bizId: 'biz-2' })).toEqual([]);

        // «Сбросить» of B empties only B's queue.
        await saveOfflineQueue(ownerB, []);
        expect(await getOfflineQueue(ownerA)).toEqual([op(ownerA, 'a1')]);
        expect(await listQueuedOperations('user-a')).toHaveLength(1);
        expect(await listQueuedOperations('user-b')).toEqual([]);
    });

    test('keys are valid SecureStore keys whatever the ids hold', () => {
        const key = shiftQueueKey({ userId: 'a:b/c', staffId: 'staff 1' });
        expect(key).toMatch(/^[\w.-]+$/);
        expect(shiftCacheKey(ownerA)).not.toBe(shiftCacheKey(ownerB));
    });

    test('a legacy single queue moves to its proven owner on first read', async () => {
        const legacy = [op(ownerA, 'old-1'), op(ownerA, 'old-2', { state: 'review' })];
        storage.set('shift_offline_queue', JSON.stringify(legacy));

        // Another person reads first: they see nothing and the queue stays as it was.
        expect(await getOfflineQueue(ownerB)).toEqual([]);
        expect(storage.get('shift_offline_queue')).toBe(JSON.stringify(legacy));
        expect(await listQueuedOperations('user-b')).toEqual([]);

        expect(await getOfflineQueue(ownerA)).toEqual(legacy);
        expect(storage.has('shift_offline_queue')).toBe(false);
        expect(await getOfflineQueue(ownerA)).toEqual(legacy);
    });

    test('a legacy queue of one person with two cards moves card by card', async () => {
        const otherCard = { userId: 'user-a', staffId: 'staff-a2' };
        storage.set('shift_offline_queue', JSON.stringify([op(ownerA, 'mine'), op(otherCard, 'other-card')]));

        expect(await listQueuedOperations('user-a')).toHaveLength(2);
        expect(await getOfflineQueue(ownerA)).toEqual([op(ownerA, 'mine')]);
        expect(JSON.parse(storage.get('shift_offline_queue') as string)).toEqual([op(otherCard, 'other-card')]);
        expect(await listQueuedOperations('user-a')).toHaveLength(2);
    });

    test('a legacy queue without a provable owner stays untouched and invisible', async () => {
        for (const legacy of [
            JSON.stringify([op(undefined, 'no-owner')]),
            JSON.stringify([op(ownerA, 'mine'), op(ownerB, 'theirs')]),
            '{damaged',
        ]) {
            storage.clear();
            storage.set('shift_offline_queue', legacy);
            expect(await getOfflineQueue(ownerA)).toEqual([]);
            expect(await listQueuedOperations('user-a')).toEqual([]);
            await clearShiftOfflineData('user-a');
            expect(storage.get('shift_offline_queue')).toBe(legacy);
        }
    });

    test('sign-out clears only the signing-out person\'s queues and caches', async () => {
        await saveOfflineQueue(ownerA, [op(ownerA, 'a1')]);
        await saveOfflineQueue(ownerB, [op(ownerB, 'b1')]);
        await saveShiftCache(financeData(), ownerA);
        await saveShiftCache(financeData(), ownerB);

        await clearShiftOfflineData('user-a');

        expect(await getOfflineQueue(ownerA)).toEqual([]);
        expect(await getShiftCache(ownerA)).toBeNull();
        expect(await getOfflineQueue(ownerB)).toEqual([op(ownerB, 'b1')]);
        expect(await getShiftCache(ownerB)).toEqual(financeData());

        // Without a known person, queues stay; only caches go.
        await clearShiftOfflineData(undefined);
        expect(await getOfflineQueue(ownerB)).toEqual([op(ownerB, 'b1')]);
        expect(await getShiftCache(ownerB)).toBeNull();
    });

    test('a session end clears every cache and keeps every queue', async () => {
        await saveOfflineQueue(ownerA, [op(ownerA, 'a1')]);
        await saveShiftCache(financeData(), ownerA);
        storage.set('shift_offline_cache', 'legacy');
        await clearShiftCache();
        expect(await getShiftCache(ownerA)).toBeNull();
        expect(storage.has('shift_offline_cache')).toBe(false);
        expect(await getOfflineQueue(ownerA)).toEqual([op(ownerA, 'a1')]);
    });
});

function financeData(): FinanceData {
    return { today: { exists: false, status: 'none', shift: null, items: [] },
        staffPercentMaster: 60, staffPercentSalon: 40, hourlyRate: null, currentHoursWorked: null,
        currentGuaranteedAmount: null, isDayOff: false } satisfies FinanceData;
}

describe('shift cache', () => {
    test('is bound to account and staff card; the legacy unscoped cache is not reused', async () => {
        await saveShiftCache(financeData(), ownerA);
        expect(await getShiftCache(ownerA)).toEqual(financeData());
        expect(await getShiftCache({ ...ownerA, userId: 'b' })).toBeNull();
        expect(await getShiftCache({ ...ownerA, staffId: 'staff-b' })).toBeNull();
        storage.clear();
        storage.set('shift_offline_cache', JSON.stringify({ owner: ownerA, data: financeData() }));
        expect(await getShiftCache(ownerA)).toBeNull();
    });
});

describe('long values are chunked (audit M7)', () => {
    test('a queue and a cache over 2 KB round-trip through chunks of at most 1800 bytes', async () => {
        const items = Array.from({ length: 40 }, (_, index) => ({ id: `item-${index}`, clientName: `Клиент ${index}`, serviceAmount: 1500 }));
        const big = [op(ownerA, 'big', { data: { expectedShiftId: 'shift', expectedRevision: 3, items } })];
        await saveOfflineQueue(ownerA, big);
        const data = { ...financeData(), today: { ...financeData().today, items: items as never } };
        await saveShiftCache(data, ownerA);

        expect(JSON.stringify(big).length).toBeGreaterThan(2048);
        for (const value of storage.values()) expect(Buffer.byteLength(value, 'utf8')).toBeLessThanOrEqual(1800);
        expect(storage.has(`${shiftQueueKey(ownerA)}__chunks_meta`)).toBe(true);
        expect(await getOfflineQueue(ownerA)).toEqual(big);
        expect(await getShiftCache(ownerA)).toEqual(data);

        // Emptying the queue removes every chunk.
        await saveOfflineQueue(ownerA, []);
        expect([...storage.keys()].filter((key) => key.startsWith(shiftQueueKey(ownerA)))).toEqual([]);
    });
});
