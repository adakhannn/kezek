/**
 * Holds the calendar at one moment, for tests whose data carry fixed dates. With the real clock they pass only for a
 * while: a date gets its year as soon as the year is another one, a package runs out, a coming visit becomes a past one
 * (on 1 January 2027 ten such tests failed at once). Only Date stands still. The timers stay real, so the waits of
 * Testing Library work as usual.
 */
const TIMERS = ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame',
    'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval',
    'setTimeout', 'clearTimeout'] as const;

/** For the whole file or, inside a describe, for its tests. */
export function holdDate(now: string): void {
    beforeEach(() => { jest.useFakeTimers({ now: new Date(now), doNotFake: [...TIMERS] }); });
    afterEach(() => { jest.useRealTimers(); });
}
