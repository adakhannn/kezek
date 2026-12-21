import * as SecureStore from 'expo-secure-store';

import {
    chunkKey,
    chunkMetaKey,
    getChunkedItem,
    removeChunkedItem,
    SECURE_STORE_CHUNK_SIZE,
    setChunkedItem,
} from '../../lib/chunkedSecureStore';

describe('chunked SecureStore values (audit M7)', () => {
    const storage = new Map<string, string>();
    const key = 'kezek.test.value';

    beforeEach(() => {
        storage.clear();
        (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (k: string) => storage.get(k) ?? null);
        (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (k: string, value: string) => {
            if (value.length > 2048) throw new Error('value too large');
            storage.set(k, value);
        });
        (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async (k: string) => {
            storage.delete(k);
        });
    });

    test('a short value round-trips in its own key', async () => {
        await setChunkedItem(key, 'short');
        expect([...storage.keys()]).toEqual([key]);
        expect(await getChunkedItem(key)).toBe('short');
    });

    test('a value over 2 KB round-trips through chunks that each fit', async () => {
        const value = 'й'.repeat(SECURE_STORE_CHUNK_SIZE * 2 + 7);
        await setChunkedItem(key, value);
        expect(storage.get(chunkMetaKey(key))).toBe('3');
        expect(storage.has(key)).toBe(false);
        expect(await getChunkedItem(key)).toBe(value);
    });

    test('a shorter value removes the stale chunks of a longer one', async () => {
        await setChunkedItem(key, 'x'.repeat(SECURE_STORE_CHUNK_SIZE * 3));
        await setChunkedItem(key, 'y'.repeat(SECURE_STORE_CHUNK_SIZE + 1));
        expect(storage.get(chunkMetaKey(key))).toBe('2');
        expect(storage.has(chunkKey(key, 2))).toBe(false);
        expect(await getChunkedItem(key)).toBe('y'.repeat(SECURE_STORE_CHUNK_SIZE + 1));

        await setChunkedItem(key, 'plain');
        expect([...storage.keys()]).toEqual([key]);
        expect(await getChunkedItem(key)).toBe('plain');
    });

    test('a long value replaces a plain one', async () => {
        await setChunkedItem(key, 'plain');
        await setChunkedItem(key, 'z'.repeat(SECURE_STORE_CHUNK_SIZE + 1));
        expect(storage.has(key)).toBe(false);
        expect(await getChunkedItem(key)).toBe('z'.repeat(SECURE_STORE_CHUNK_SIZE + 1));
    });

    test('a missing chunk never reads as a cut value', async () => {
        await setChunkedItem(key, 'x'.repeat(SECURE_STORE_CHUNK_SIZE * 2));
        storage.delete(chunkKey(key, 1));
        expect(await getChunkedItem(key)).toBeNull();
    });

    test('remove deletes the value, the meta and every chunk', async () => {
        await setChunkedItem(key, 'x'.repeat(SECURE_STORE_CHUNK_SIZE * 2));
        storage.set(key, 'stale');
        await removeChunkedItem(key);
        expect([...storage.keys()]).toEqual([]);
        expect(await getChunkedItem(key)).toBeNull();
    });
});
