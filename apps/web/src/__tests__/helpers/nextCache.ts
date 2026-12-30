/**
 * unstable_cache as Next.js 16 does it (dist/server/web/spec-extension/unstable-cache.js): «If the entry is stale we return it but revalidate
 * the entry in the background. If the entry is missing or invalid we generate a new entry and return it.» The reading behind is left out when
 * the same request has already started one. For `jest.mock('next/cache')`.
 */
export function cacheLikeNext() {
    const entries = new Map<string, { at: number; json: string }>();
    const state = {
        /** Next starts a reading of its own behind an expired answer. */
        readsBehind: true,
        behind: [] as Promise<unknown>[],
        clear() {
            entries.clear();
            state.behind.length = 0;
            state.readsBehind = true;
        },
    };
    const unstable_cache = (read: (...args: unknown[]) => Promise<unknown>, keys: string[], options: { revalidate: number }) =>
        async (...args: unknown[]) => {
            const key = JSON.stringify([keys, args]);
            const store = async () => {
                const value = await read(...args);
                entries.set(key, { at: Date.now(), json: JSON.stringify(value) });
                return value;
            };
            const entry = entries.get(key);
            if (!entry) return store();
            if (Date.now() - entry.at > options.revalidate * 1000 && state.readsBehind) state.behind.push(store().catch(() => undefined));
            return JSON.parse(entry.json);
        };
    return { unstable_cache, state };
}
