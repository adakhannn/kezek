import { unstable_cache } from 'next/cache';

import { keepAnswer } from '@/lib/keepAnswer';

const mockEntries = new Map<string, { at: number; json: string }>();
const mockBehind: Promise<unknown>[] = [];

// unstable_cache as Next.js 16 does it (dist/server/web/spec-extension/unstable-cache.js): «If the entry is stale we return it but
// revalidate the entry in the background. If the entry is missing or invalid we generate a new entry and return it.»
jest.mock('next/cache', () => ({
    unstable_cache: (read: (...args: unknown[]) => Promise<unknown>, keys: string[], options: { revalidate: number }) =>
        async (...args: unknown[]) => {
            const key = JSON.stringify([keys, args]);
            const store = async () => {
                const value = await read(...args);
                mockEntries.set(key, { at: Date.now(), json: JSON.stringify(value) });
                return value;
            };
            const entry = mockEntries.get(key);
            if (!entry) return store();
            if (Date.now() - entry.at > options.revalidate * 1000) mockBehind.push(store().catch(() => undefined));
            return JSON.parse(entry.json);
        },
}));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn() }));

const { logWarn } = jest.requireMock('@/lib/log');
const DAY_MS = 24 * 60 * 60 * 1000;

/** What the database says now; `calls` counts the readings. */
function base(first: string) {
    const state = { price: first, calls: 0, fails: false, silent: false };
    const read = async (slug: string) => {
        state.calls += 1;
        if (state.silent) return new Promise<string>(() => undefined);
        if (state.fails) throw new Error('the database is away');
        return `${slug}: ${state.price}`;
    };
    return { state, read };
}

let name = 0;
const keep = (read: (slug: string) => Promise<string>) => keepAnswer(read, { name: `test-${(name += 1)}`, seconds: 60, tag: 'test' });

beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-27T06:00:00Z') });
    mockEntries.clear();
    mockBehind.length = 0;
    logWarn.mockClear();
});
afterEach(() => jest.useRealTimers());

describe('keepAnswer', () => {
    test('within its time one reading serves everybody', async () => {
        const { state, read } = base('300');
        const load = keep(read);
        expect(await load('salon')).toBe('salon: 300');
        state.price = '310';
        jest.setSystemTime(Date.now() + 59_000);
        expect(await load('salon')).toBe('salon: 300');
        expect(state.calls).toBe(1);
        // Another salon has an answer of its own.
        expect(await load('other')).toBe('other: 310');
    });

    test('the first visitor after a quiet day gets the new answer, not the one of yesterday', async () => {
        const { state, read } = base('300');
        const load = keep(read);
        const bare = unstable_cache(read, ['bare'], { revalidate: 60 });
        await load('salon');
        await bare('salon');
        state.price = '310';
        jest.setSystemTime(Date.now() + DAY_MS);
        expect(await bare('salon')).toBe('salon: 300');
        expect(await load('salon')).toBe('salon: 310');
        await Promise.all(mockBehind);
        // The next visitor is served from what was kept again.
        const { calls } = state;
        expect(await load('salon')).toBe('salon: 310');
        expect(state.calls).toBe(calls);
    });

    test('while the database is away the old answer is shown and the failure is written down', async () => {
        const { state, read } = base('300');
        const load = keep(read);
        await load('salon');
        state.fails = true;
        jest.setSystemTime(Date.now() + DAY_MS);
        expect(await load('salon')).toBe('salon: 300');
        expect(logWarn).toHaveBeenCalledTimes(1);
    });

    test('a silent database holds the visitor for three seconds, not longer', async () => {
        const { state, read } = base('300');
        const load = keep(read);
        await load('salon');
        state.silent = true;
        jest.setSystemTime(Date.now() + DAY_MS);
        const shown = jest.fn();
        const answer = load('salon').then(shown);
        await jest.advanceTimersByTimeAsync(2900);
        expect(shown).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(200);
        await answer;
        expect(shown).toHaveBeenCalledWith('salon: 300');
        expect(jest.getTimerCount()).toBe(0);
    });

    test('a first reading that fails throws and is not kept', async () => {
        const { state, read } = base('300');
        const load = keep(read);
        state.fails = true;
        await expect(load('salon')).rejects.toThrow('the database is away');
        state.fails = false;
        expect(await load('salon')).toBe('salon: 300');
    });
});
