import { unstable_cache } from 'next/cache';

import { keepAnswer } from '@/lib/keepAnswer';

const mockEntries = new Map<string, { at: number; json: string }>();
const mockBehind: Promise<unknown>[] = [];
const mockNext = { readsBehind: true };

// unstable_cache as Next.js 16 does it (dist/server/web/spec-extension/unstable-cache.js): «If the entry is stale we return it but
// revalidate the entry in the background. If the entry is missing or invalid we generate a new entry and return it.» The reading behind
// is left out when the same request has already started one.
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
            if (Date.now() - entry.at > options.revalidate * 1000 && mockNext.readsBehind) mockBehind.push(store().catch(() => undefined));
            return JSON.parse(entry.json);
        },
}));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn() }));

const { logWarn } = jest.requireMock('@/lib/log');
const DAY_MS = 24 * 60 * 60 * 1000;

/** What the database says now; `calls` counts the readings, `takes` is how long one lasts. */
function base(first: string) {
    const state = { price: first, calls: 0, fails: false, takes: 0 };
    const read = async (slug: string) => {
        state.calls += 1;
        if (state.takes) await new Promise((resolve) => { setTimeout(resolve, state.takes); });
        if (state.fails) throw new Error('the database is away');
        return `${slug}: ${state.price}`;
    };
    return { state, read };
}

let name = 0;
const keep = (read: (slug: string) => Promise<string>) => keepAnswer(read, { name: `test-${(name += 1)}`, seconds: 60, tag: 'test' });

/** What a visitor who comes now has on the screen after `ms`: null while the page is still waiting. */
async function shownAfter(load: (slug: string) => Promise<string>, ms: number) {
    let shown: string | null = null;
    void load('salon').then((answer) => { shown = answer; });
    await jest.advanceTimersByTimeAsync(ms);
    return () => shown;
}

beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-27T06:00:00Z') });
    mockEntries.clear();
    mockBehind.length = 0;
    mockNext.readsBehind = true;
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

    test('bare unstable_cache shows the first visitor after a quiet day the answer of yesterday', async () => {
        const { state, read } = base('300');
        const bare = unstable_cache(read, ['bare'], { revalidate: 60 });
        await bare('salon');
        state.price = '310';
        jest.setSystemTime(Date.now() + DAY_MS);
        expect(await bare('salon')).toBe('salon: 300');
    });

    test('here the first visitor after a quiet day gets the new answer, and one reading serves them and those who come next', async () => {
        const { state, read } = base('300');
        const load = keep(read);
        await load('salon');
        state.price = '310';
        jest.setSystemTime(Date.now() + DAY_MS);
        expect(await load('salon')).toBe('salon: 310');
        await Promise.all(mockBehind);
        expect(await load('salon')).toBe('salon: 310');
        expect(state.calls).toBe(2);
    });

    test('when Next has started no reading of its own, the visitor still gets the new answer', async () => {
        const { state, read } = base('300');
        const load = keep(read);
        await load('salon');
        state.price = '310';
        mockNext.readsBehind = false;
        jest.setSystemTime(Date.now() + DAY_MS);
        expect(await load('salon')).toBe('salon: 310');
    });

    test('a database that has gone to sleep is waited for: five seconds are not too long', async () => {
        const { state, read } = base('300');
        const load = keep(read);
        await load('salon');
        Object.assign(state, { price: '310', takes: 5000 });
        jest.setSystemTime(Date.now() + DAY_MS);
        const shown = await shownAfter(load, 4900);
        expect(shown()).toBeNull();
        await jest.advanceTimersByTimeAsync(200);
        expect(shown()).toBe('salon: 310');
        expect(state.calls).toBe(2);
        expect(jest.getTimerCount()).toBe(0);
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

    test('a silent database holds one visitor for eight seconds and nobody else for the next half a minute', async () => {
        const { state, read } = base('300');
        const load = keep(read);
        await load('salon');
        Object.assign(state, { price: '310', takes: DAY_MS });
        jest.setSystemTime(Date.now() + DAY_MS);
        const first = await shownAfter(load, 7900);
        expect(first()).toBeNull();
        await jest.advanceTimersByTimeAsync(200);
        expect(first()).toBe('salon: 300');
        expect((await shownAfter(load, 0))()).toBe('salon: 300');
        // Then somebody tries again, and by now it answers.
        state.takes = 0;
        await jest.advanceTimersByTimeAsync(30_000);
        expect((await shownAfter(load, 0))()).toBe('salon: 310');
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
