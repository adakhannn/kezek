import * as SecureStore from 'expo-secure-store';

/**
 * SecureStore values over ~2 KB may fail to save (Android keystore, iOS keychain warnings), so long
 * values are split into chunks (audit M7). One module for every writer: the Supabase session
 * (secureSessionStorage), the offline bookings cache and the shift queue and cache (unsent money).
 *
 * Layout under a key K:
 * - a short value lives in K itself;
 * - a long value lives in a generation of chunks `K__chunk_<g>_0 … K__chunk_<g>_{n-1}` (g is `a` or `b`),
 *   and `K__chunks_meta` holds `v2.<g>.<n>`.
 * Earlier builds wrote chunks `K__chunk_0 …` with a plain number n in the meta; that layout stays
 * readable (a stored session must survive the update) and is replaced on the next write.
 *
 * Chunks are cut by UTF-8 bytes on code point boundaries: Cyrillic takes two bytes a letter, and a
 * cut surrogate pair (an emoji) would come back as U+FFFD.
 *
 * A rewrite is crash-safe: the new chunks go under the other generation, then the meta flips in one
 * write, then the old generation is deleted. A write that dies halfway leaves the old value readable;
 * its leftovers are removed by the next write or remove.
 */
export const SECURE_STORE_CHUNK_BYTES = 1800;
const META_SUFFIX = '__chunks_meta';
const CHUNK_SUFFIX = '__chunk_';

type Generation = 'a' | 'b';
type Layout =
    | { kind: 'none' }
    | { kind: 'legacy'; count: number }
    | { kind: 'v2'; generation: Generation; count: number };

export function chunkMetaKey(key: string): string {
    return `${key}${META_SUFFIX}`;
}

/** A chunk key; without a generation, the earlier layout's key. */
export function chunkKey(key: string, index: number, generation?: Generation): string {
    return generation ? `${key}${CHUNK_SUFFIX}${generation}_${index}` : `${key}${CHUNK_SUFFIX}${index}`;
}

/** UTF-8 length of one code point. */
function codePointBytes(codePoint: number): number {
    if (codePoint < 0x80) return 1;
    if (codePoint < 0x800) return 2;
    if (codePoint < 0x10000) return 3;
    return 4;
}

export function utf8ByteLength(value: string): number {
    let bytes = 0;
    for (const char of value) bytes += codePointBytes(char.codePointAt(0) as number);
    return bytes;
}

/** Splits into parts of at most `maxBytes` UTF-8 bytes, never inside a code point. */
export function splitByUtf8Bytes(value: string, maxBytes = SECURE_STORE_CHUNK_BYTES): string[] {
    const parts: string[] = [];
    let current = '';
    let currentBytes = 0;
    for (const char of value) {
        const bytes = codePointBytes(char.codePointAt(0) as number);
        if (currentBytes + bytes > maxBytes && current) {
            parts.push(current);
            current = '';
            currentBytes = 0;
        }
        current += char;
        currentBytes += bytes;
    }
    if (current) parts.push(current);
    return parts;
}

function parseLayout(meta: string | null): Layout {
    if (!meta) return { kind: 'none' };
    if (/^\d+$/.test(meta)) {
        const count = Number(meta);
        return count > 0 ? { kind: 'legacy', count } : { kind: 'none' };
    }
    const match = /^v2\.([ab])\.(\d+)$/.exec(meta);
    if (match && Number(match[2]) > 0) return { kind: 'v2', generation: match[1] as Generation, count: Number(match[2]) };
    return { kind: 'none' };
}

async function readLayout(key: string): Promise<Layout> {
    return parseLayout(await SecureStore.getItemAsync(chunkMetaKey(key)));
}

/** Deletes chunks from `from` on while they exist: a write stores them in order, so leftovers are contiguous. */
async function deleteChunksFrom(key: string, from: number, generation?: Generation): Promise<void> {
    for (let index = from; ; index += 1) {
        const chunk = chunkKey(key, index, generation);
        if ((await SecureStore.getItemAsync(chunk)) == null) return;
        await SecureStore.deleteItemAsync(chunk);
    }
}

async function deleteChunks(key: string, count: number, generation?: Generation): Promise<void> {
    for (let index = 0; index < count; index += 1) await SecureStore.deleteItemAsync(chunkKey(key, index, generation));
    // Anything past the count is a leftover of an interrupted or longer earlier write.
    await deleteChunksFrom(key, count, generation);
}

async function deleteLayout(key: string, layout: Layout): Promise<void> {
    if (layout.kind === 'legacy') await deleteChunks(key, layout.count);
    if (layout.kind === 'v2') await deleteChunks(key, layout.count, layout.generation);
}

/** Every chunk not of `keep`: the old layout and leftovers of interrupted writes. */
async function deleteLeftovers(key: string, keep?: Generation): Promise<void> {
    for (const generation of ['a', 'b'] as const) {
        if (generation !== keep) await deleteChunksFrom(key, 0, generation);
    }
    await deleteChunksFrom(key, 0);
}

/**
 * The stored value, or null when nothing is stored. A chunked value with a missing chunk reads as
 * the plain key's value (null after a chunked write), never as a cut string.
 */
export async function getChunkedItem(key: string): Promise<string | null> {
    const layout = await readLayout(key);
    if (layout.kind === 'none') return SecureStore.getItemAsync(key);
    const generation = layout.kind === 'v2' ? layout.generation : undefined;
    const parts: string[] = [];
    for (let index = 0; index < layout.count; index += 1) {
        const part = await SecureStore.getItemAsync(chunkKey(key, index, generation));
        if (part == null) return SecureStore.getItemAsync(key);
        parts.push(part);
    }
    return parts.join('');
}

export async function setChunkedItem(key: string, value: string): Promise<void> {
    const previous = await readLayout(key);

    if (utf8ByteLength(value) <= SECURE_STORE_CHUNK_BYTES) {
        // One write replaces a plain value; a chunked one stays readable until the meta goes.
        await SecureStore.setItemAsync(key, value);
        await SecureStore.deleteItemAsync(chunkMetaKey(key));
        await deleteLayout(key, previous);
        await deleteLeftovers(key);
        return;
    }

    const generation: Generation = previous.kind === 'v2' && previous.generation === 'a' ? 'b' : 'a';
    // Leftovers of an interrupted write into this generation go first.
    await deleteChunksFrom(key, 0, generation);
    const parts = splitByUtf8Bytes(value);
    for (let index = 0; index < parts.length; index += 1) {
        await SecureStore.setItemAsync(chunkKey(key, index, generation), parts[index]);
    }
    // The flip: from here on readers get the new value.
    await SecureStore.setItemAsync(chunkMetaKey(key), `v2.${generation}.${parts.length}`);
    await SecureStore.deleteItemAsync(key);
    await deleteLayout(key, previous);
    await deleteLeftovers(key, generation);
}

export async function removeChunkedItem(key: string): Promise<void> {
    const layout = await readLayout(key);
    await SecureStore.deleteItemAsync(chunkMetaKey(key));
    await SecureStore.deleteItemAsync(key);
    await deleteLayout(key, layout);
    await deleteLeftovers(key);
}
