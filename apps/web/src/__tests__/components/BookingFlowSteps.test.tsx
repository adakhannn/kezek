/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react';

import { BOOKING_STEP, useBookingSteps } from '@/app/b/[slug]/hooks/useBookingSteps';

// Direction C §4.1: services are chosen on the salon page (step 1 of 3); the flow is «Время» → «Проверка».

const t = (_key: string, fallback?: string) => fallback ?? _key;
const all = { slotReady: true, ready: true, t };

test('«Время» is step 2 of 3 and «Проверка» step 3 of 3', () => {
    const { result } = renderHook(() => useBookingSteps(all));
    expect(result.current.step).toBe(BOOKING_STEP.time);
    expect(result.current).toMatchObject({ position: 2, total: 3, label: 'Время' });
    act(() => result.current.goNext());
    expect(result.current).toMatchObject({ step: BOOKING_STEP.review, position: 3, total: 3, label: 'Проверка' });
});

it.each([1, 2, 3, 4, 0, Number.NaN])('an old link to step %s opens «Время»', (initialStep) => {
    const { result } = renderHook(() => useBookingSteps({ ...all, initialStep }));
    expect(result.current.step).toBe(BOOKING_STEP.time);
});

test('a link to «Проверка» keeps it while the choice loads, then needs a chosen time', () => {
    const { result, rerender } = renderHook(({ ready, slotReady }) => useBookingSteps({ ...all, ready, slotReady, initialStep: 5 }), {
        initialProps: { ready: false, slotReady: false },
    });
    expect(result.current.step).toBe(BOOKING_STEP.time);
    rerender({ ready: false, slotReady: true });
    expect(result.current.step).toBe(BOOKING_STEP.review);
    rerender({ ready: true, slotReady: false });
    expect(result.current.step).toBe(BOOKING_STEP.time);
    // Once clamped, a time chosen later does not jump to «Проверка» by itself.
    rerender({ ready: true, slotReady: true });
    expect(result.current.step).toBe(BOOKING_STEP.time);
});

test('«Дальше» needs a time; «Назад» on «Время» is left to the caller', () => {
    const { result, rerender } = renderHook(({ slotReady }) => useBookingSteps({ ...all, slotReady }), { initialProps: { slotReady: false } });
    act(() => result.current.goNext());
    expect(result.current.step).toBe(BOOKING_STEP.time);
    let handled = true;
    act(() => { handled = result.current.goPrev(); });
    expect(handled).toBe(false);
    rerender({ slotReady: true });
    act(() => result.current.goNext());
    expect(result.current.step).toBe(BOOKING_STEP.review);
    act(() => { handled = result.current.goPrev(); });
    expect(handled).toBe(true);
    expect(result.current.step).toBe(BOOKING_STEP.time);
});

test('«Изменить» returns to «Время» with the time kept', () => {
    const { result } = renderHook(() => useBookingSteps({ ...all, initialStep: 5 }));
    expect(result.current.step).toBe(BOOKING_STEP.review);
    act(() => result.current.goToTime());
    expect(result.current.step).toBe(BOOKING_STEP.time);
    act(() => result.current.goNext());
    expect(result.current.step).toBe(BOOKING_STEP.review);
});
