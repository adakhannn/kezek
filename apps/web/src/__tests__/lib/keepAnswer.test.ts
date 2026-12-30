import { unstable_cache } from 'next/cache';

import { keepAnswer } from '@/lib/keepAnswer';

jest.mock('next/cache', () => jest.requireActual('@/__tests__/helpers/nextCache').cacheLikeNext());
jest.mock('@/lib/log', () => ({ logWarn: jest.fn() }));

const { state: next } = jest.requireMock('next/cache');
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
    next.clear();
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
        await Promise.all(next.behind);
        expect(await load('salon')).toBe('salon: 310');
        expect(state.calls).toBe(2);
    });

    test('when Next has started no reading of its own, the visitor still gets the new answer', async () => {
        const { state, read } = base('300');
        const load = keep(read);
        await load('salon');
        state.price = '310';
        next.readsBehind = false;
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

    test('an answer about this very moment serves a database that fails only while it is young; then nothing is claimed', async () => {
        const { state, read } = base('14:00');
        const load = keepAnswer(read, { name: 'moment', seconds: 60, oldSeconds: 300, tag: 'test' });
        await load('salon');
        state.fails = true;
        jest.setSystemTime(Date.now() + 299_000);
        expect(await load('salon')).toBe('salon: 14:00');
        jest.setSystemTime(Date.now() + 2000);
        await expect(load('salon')).rejects.toThrow('the database is away');
        state.fails = false;
        expect(await load('salon')).toBe('salon: 14:00');
    });

    test('a failure of a moment ago does not refuse those who cannot be told the old answer: they wait for the new one, two seconds at most', async () => {
        const { state, read } = base('14:00');
        const load = keepAnswer(read, { name: 'refused', seconds: 60, oldSeconds: 300, tag: 'test' });
        for (const slug of ['salon', 'other', 'third']) await load(slug);
        jest.setSystemTime(Date.now() + 600_000);
        state.fails = true;
        await expect(load('salon')).rejects.toThrow('the database is away');

        // The database is back, and nobody has to wait half a minute to hear of it. The reading that Next has started is the only one.
        Object.assign(state, { fails: false, price: '15:00', calls: 0 });
        jest.setSystemTime(Date.now() + 2000);
        expect(await load('other')).toBe('other: 15:00');
        expect(state.calls).toBe(1);

        state.takes = DAY_MS;
        const refused = jest.fn();
        void load('third').catch(refused);
        await jest.advanceTimersByTimeAsync(1900);
        expect(refused).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(200);
        expect(refused).toHaveBeenCalledWith(new Error('no answer in 2000 ms'));

        // Nor does that refusal prolong the half a minute: after it somebody waits the whole time again, for a database that is only slow.
        await jest.advanceTimersByTimeAsync(26_000);
        state.takes = 3000;
        expect((await shownAfter(load, 3000))()).toBe('salon: 15:00');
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

    describe('atHand: what is kept, for a page that shows it until the new answer has come', () => {
        test('after a quiet day: the answer of yesterday at once, with its age, and the new one when it is read; one reading for both', async () => {
            const { state, read } = base('300');
            const load = keep(read);
            await load('salon');
            const readAt = Date.now();
            Object.assign(state, { price: '310', takes: 2000 });
            jest.setSystemTime(Date.now() + DAY_MS);
            const { kept, now } = load.atHand('salon');
            expect(await kept).toEqual({ readAt, answer: 'salon: 300' });
            await jest.advanceTimersByTimeAsync(2000);
            expect(await now).toBe('salon: 310');
            expect(state.calls).toBe(2);
        });

        test('nothing kept: that is known at once, the first reading is not waited for', async () => {
            const { state, read } = base('300');
            state.takes = 2000;
            const { kept, now } = keep(read).atHand('salon');
            let known: unknown = 'nothing yet';
            void kept.then((answer) => { known = answer; });
            await jest.advanceTimersByTimeAsync(1);
            expect(known).toBeNull();
            await jest.advanceTimersByTimeAsync(2000);
            expect(await now).toBe('salon: 300');
        });

        test('within its time both are the same answer', async () => {
            const { state, read } = base('300');
            const load = keep(read);
            await load('salon');
            const { kept, now } = load.atHand('salon');
            expect((await kept)?.answer).toBe('salon: 300');
            expect(await now).toBe('salon: 300');
            expect(state.calls).toBe(1);
        });

        test('a first reading that fails: nothing is kept, and only who waits for the new answer hears of it', async () => {
            const { state, read } = base('300');
            state.fails = true;
            const unheard = jest.fn();
            process.on('unhandledRejection', unheard);
            const { kept } = keep(read).atHand('salon');
            expect(await kept).toBeNull();
            await expect(keep(read).atHand('salon').now).rejects.toThrow('the database is away');
            await new Promise((resolve) => { jest.requireActual<typeof import('node:timers')>('node:timers').setImmediate(resolve); });
            process.off('unhandledRejection', unheard);
            expect(unheard).not.toHaveBeenCalled();
        });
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
