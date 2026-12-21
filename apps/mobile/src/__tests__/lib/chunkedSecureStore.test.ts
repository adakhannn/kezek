import * as SecureStore from 'expo-secure-store';

import {
    chunkKey,
    chunkMetaKey,
    getChunkedItem,
    removeChunkedItem,
    SECURE_STORE_CHUNK_BYTES,
    setChunkedItem,
    splitByUtf8Bytes,
    utf8ByteLength,
} from '../../lib/chunkedSecureStore';

const bytes = (value: string) => Buffer.byteLength(value, 'utf8');

describe('chunked SecureStore values (audit M7)', () => {
    const storage = new Map<string, string>();
    const key = 'kezek.test.value';
    let failAfterWrites: number | null = null;

    beforeEach(() => {
        storage.clear();
        failAfterWrites = null;
        (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (k: string) => storage.get(k) ?? null);
        (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (k: string, value: string) => {
            if (failAfterWrites !== null) {
                if (failAfterWrites === 0) throw new Error('app killed');
                failAfterWrites -= 1;
            }
            if (bytes(value) > 2048) throw new Error('value too large');
            storage.set(k, value);
        });
        (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async (k: string) => {
            storage.delete(k);
        });
    });

    test('byte length and splitting follow UTF-8 and never cut a code point', () => {
        expect(utf8ByteLength('aй€😀')).toBe(1 + 2 + 3 + 4);
        expect(utf8ByteLength('😀')).toBe(bytes('😀'));
        // An emoji exactly on the boundary goes whole into the next part.
        const value = `${'a'.repeat(SECURE_STORE_CHUNK_BYTES - 2)}😀tail`;
        const parts = splitByUtf8Bytes(value);
        expect(parts[0]).toBe('a'.repeat(SECURE_STORE_CHUNK_BYTES - 2));
        expect(parts[1].startsWith('😀')).toBe(true);
        expect(parts.join('')).toBe(value);
        for (const part of parts) expect(part.includes('\uFFFD')).toBe(false);
    });

    test('a short value (in bytes) round-trips in its own key', async () => {
        await setChunkedItem(key, 'short');
        expect([...storage.keys()]).toEqual([key]);
        expect(await getChunkedItem(key)).toBe('short');
    });

    test('Cyrillic under 1800 characters but over the byte limit is chunked, every chunk within the limit', async () => {
        const value = JSON.stringify({ name: 'Клиент Айгуль', note: 'й'.repeat(1500) });
        expect(value.length).toBeLessThan(SECURE_STORE_CHUNK_BYTES);
        expect(bytes(value)).toBeGreaterThan(SECURE_STORE_CHUNK_BYTES);
        await setChunkedItem(key, value);
        expect(storage.has(key)).toBe(false);
        expect(storage.get(chunkMetaKey(key))).toMatch(/^v2\.[ab]\.2$/);
        for (const stored of storage.values()) expect(bytes(stored)).toBeLessThanOrEqual(SECURE_STORE_CHUNK_BYTES);
        expect(await getChunkedItem(key)).toBe(value);
    });

    test('an emoji in a client\'s name survives a chunk boundary', async () => {
        const value = `${'a'.repeat(SECURE_STORE_CHUNK_BYTES - 1)}👩‍🦰 Айгуль`;
        await setChunkedItem(key, value);
        expect(await getChunkedItem(key)).toBe(value);
    });

    test('the earlier layout (plain number meta) stays readable and is replaced on the next write', async () => {
        storage.set(chunkMetaKey(key), '3');
        storage.set(chunkKey(key, 0), 'old-');
        storage.set(chunkKey(key, 1), 'session-');
        storage.set(chunkKey(key, 2), 'token');
        expect(await getChunkedItem(key)).toBe('old-session-token');

        const value = 'n'.repeat(SECURE_STORE_CHUNK_BYTES + 5);
        await setChunkedItem(key, value);
        expect(await getChunkedItem(key)).toBe(value);
        expect([...storage.keys()].sort()).toEqual([chunkKey(key, 0, 'a'), chunkKey(key, 1, 'a'), chunkMetaKey(key)].sort());
    });

    test('a write killed after some chunks leaves the old value readable; the next write removes the leftovers', async () => {
        const old = 'o'.repeat(SECURE_STORE_CHUNK_BYTES * 2 + 1);
        await setChunkedItem(key, old);
        const before = new Set(storage.keys());

        failAfterWrites = 2;
        await expect(setChunkedItem(key, 'x'.repeat(SECURE_STORE_CHUNK_BYTES * 3 + 1))).rejects.toThrow('app killed');
        expect(await getChunkedItem(key)).toBe(old);
        const leftovers = [...storage.keys()].filter((k) => !before.has(k));
        expect(leftovers).toHaveLength(2);

        failAfterWrites = null;
        const next = 'y'.repeat(SECURE_STORE_CHUNK_BYTES + 1);
        await setChunkedItem(key, next);
        expect(await getChunkedItem(key)).toBe(next);
        expect(storage.size).toBe(3); // two chunks and the meta, nothing else
    });

    test('a killed short write keeps the old chunked value; remove deletes every generation and leftover', async () => {
        await setChunkedItem(key, 'x'.repeat(SECURE_STORE_CHUNK_BYTES * 2));
        storage.set(chunkKey(key, 0, 'b'), 'leftover');
        storage.set(chunkKey(key, 0), 'old-layout-leftover');
        storage.set(key, 'plain written, meta not yet deleted');
        expect(await getChunkedItem(key)).toBe('x'.repeat(SECURE_STORE_CHUNK_BYTES * 2));

        await removeChunkedItem(key);
        expect([...storage.keys()]).toEqual([]);
        expect(await getChunkedItem(key)).toBeNull();
    });

    test('a shorter value removes the chunks of a longer one', async () => {
        await setChunkedItem(key, 'x'.repeat(SECURE_STORE_CHUNK_BYTES * 3));
        await setChunkedItem(key, 'y'.repeat(SECURE_STORE_CHUNK_BYTES + 1));
        expect(storage.size).toBe(3);
        expect(await getChunkedItem(key)).toBe('y'.repeat(SECURE_STORE_CHUNK_BYTES + 1));

        await setChunkedItem(key, 'plain');
        expect([...storage.keys()]).toEqual([key]);
        expect(await getChunkedItem(key)).toBe('plain');
    });

    test('a missing chunk never reads as a cut value', async () => {
        await setChunkedItem(key, 'x'.repeat(SECURE_STORE_CHUNK_BYTES * 2));
        storage.delete(chunkKey(key, 1, 'a'));
        expect(await getChunkedItem(key)).toBeNull();
    });
});
