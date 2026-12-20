/**
 * @jest-environment jsdom
 */
import { IDLE_MS, onActiveAgain, resetUserActivityForTests, shouldPollNow } from '@/lib/userActivity';

describe('userActivity (audit A4: no timer reads from an idle or hidden page)', () => {
    afterEach(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    });

    test('a visible page used recently reads; an untouched one stops after IDLE_MS', () => {
        const start = 1_000_000;
        resetUserActivityForTests(start);
        expect(shouldPollNow(start + 1_000)).toBe(true);
        expect(shouldPollNow(start + IDLE_MS + 1)).toBe(false);
    });

    test('a hidden tab does not read', () => {
        resetUserActivityForTests(Date.now());
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        expect(shouldPollNow()).toBe(false);
    });

    test('the first touch after a pause calls the listeners once', () => {
        resetUserActivityForTests(Date.now() - IDLE_MS - 1);
        const listener = jest.fn();
        const stop = onActiveAgain(listener);
        window.dispatchEvent(new Event('pointerdown'));
        window.dispatchEvent(new Event('pointerdown'));
        expect(listener).toHaveBeenCalledTimes(1);
        expect(shouldPollNow()).toBe(true);
        stop();
    });
});
