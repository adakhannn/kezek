import * as SecureStore from 'expo-secure-store';

/**
 * SecureStore values over ~2 KB may fail to save (Android keystore, iOS keychain warnings), so long
 * values are split into chunks (audit M7). One module for every writer: the Supabase session
 * (secureSessionStorage), the offline bookings cache and the shift queue and cache.
 *
 * Layout under a key K (unchanged from the earlier copies, so stored sessions stay readable):
 * - a short value lives in K itself;
 * - a long value lives in K__chunk_0 … K__chunk_{n-1}, and K__chunks_meta holds n.
 * Reading looks at the meta first; a write removes what the other layout and a longer earlier
 * value left behind (stale chunks).
 */
export const SECURE_STORE_CHUNK_SIZE = 1800;
const META_SUFFIX = '__chunks_meta';
const CHUNK_SUFFIX = '__chunk_';

export function chunkMetaKey(key: string): string {
    return `${key}${META_SUFFIX}`;
}

export function chunkKey(key: string, index: number): string {
    return `${key}${CHUNK_SUFFIX}${index}`;
}

async function readChunkCount(key: string): Promise<number> {
    const raw = await SecureStore.getItemAsync(chunkMetaKey(key));
    const count = Number(raw || 0);
    return Number.isInteger(count) && count > 0 ? count : 0;
}

async function deleteChunks(key: string, from: number, to: number): Promise<void> {
    for (let index = from; index < to; index += 1) {
        await SecureStore.deleteItemAsync(chunkKey(key, index));
    }
}

/**
 * The stored value, or null when nothing is stored. A chunked value with a missing chunk reads as
 * the plain key's value (null after a chunked write), never as a cut string.
 */
export async function getChunkedItem(key: string): Promise<string | null> {
    const count = await readChunkCount(key);
    if (count > 0) {
        const parts: string[] = [];
        for (let index = 0; index < count; index += 1) {
            const part = await SecureStore.getItemAsync(chunkKey(key, index));
            if (part == null) return SecureStore.getItemAsync(key);
            parts.push(part);
        }
        return parts.join('');
    }
    return SecureStore.getItemAsync(key);
}

export async function setChunkedItem(key: string, value: string): Promise<void> {
    const previousCount = await readChunkCount(key);
    if (value.length <= SECURE_STORE_CHUNK_SIZE) {
        await SecureStore.setItemAsync(key, value);
        // The meta goes first: a reader in between already gets the new plain value.
        await SecureStore.deleteItemAsync(chunkMetaKey(key));
        await deleteChunks(key, 0, previousCount);
        return;
    }

    const parts: string[] = [];
    for (let index = 0; index < value.length; index += SECURE_STORE_CHUNK_SIZE) {
        parts.push(value.slice(index, index + SECURE_STORE_CHUNK_SIZE));
    }
    for (let index = 0; index < parts.length; index += 1) {
        await SecureStore.setItemAsync(chunkKey(key, index), parts[index]);
    }
    await SecureStore.setItemAsync(chunkMetaKey(key), String(parts.length));
    await SecureStore.deleteItemAsync(key);
    await deleteChunks(key, parts.length, previousCount);
}

export async function removeChunkedItem(key: string): Promise<void> {
    const count = await readChunkCount(key);
    await SecureStore.deleteItemAsync(chunkMetaKey(key));
    await deleteChunks(key, 0, count);
    await SecureStore.deleteItemAsync(key);
}
