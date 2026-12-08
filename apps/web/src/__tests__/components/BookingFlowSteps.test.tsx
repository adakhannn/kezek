/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react';

import { BOOKING_STEP, useBookingSteps } from '@/app/b/[slug]/hooks/useBookingSteps';

const t = (_key: string, fallback?: string) => fallback ?? _key;
const all = { showBranchStep: true, branchId: 'branch', servicesReady: true, staffReady: true, slotReady: true, ready: true, t };

test('the order is Филиал → Услуга → Мастер → Время → Проверка', () => {
    const { result } = renderHook(() => useBookingSteps(all));
    expect(result.current.steps.map((item) => item.label)).toEqual(['Филиал', 'Услуга', 'Мастер', 'Время', 'Проверка']);
    expect(result.current.step).toBe(BOOKING_STEP.branch);
    expect(result.current.position).toBe(1);
    expect(result.current.total).toBe(5);
});

test('one branch: the flow starts at «Услуга» and counts four steps', () => {
    const { result } = renderHook(() => useBookingSteps({ ...all, showBranchStep: false }));
    expect(result.current.step).toBe(BOOKING_STEP.service);
    expect(result.current.isFirstStep).toBe(true);
    expect(result.current.position).toBe(1);
    expect(result.current.total).toBe(4);
    let left = true;
    act(() => { left = result.current.goPrev(); });
    expect(left).toBe(false);
});

it.each([
    ['branch', { branchId: '' }, BOOKING_STEP.branch],
    ['services', { servicesReady: false }, BOOKING_STEP.service],
    ['master', { staffReady: false }, BOOKING_STEP.master],
    ['time', { slotReady: false }, BOOKING_STEP.time],
] as const)('a link to the review without a %s lands on the step that needs it', (_name, missing, expected) => {
    const { result } = renderHook(() => useBookingSteps({ ...all, ...missing, initialStep: 5 }));
    expect(result.current.step).toBe(expected);
    expect(result.current.canGoNext).toBe(false);
    act(() => result.current.goNext());
    expect(result.current.step).toBe(expected);
});

test('the requested step is kept while the data loads, then clamped', () => {
    const { result, rerender } = renderHook(({ ready, branchId }) => useBookingSteps({ ...all, ready, branchId, initialStep: 4 }), {
        initialProps: { ready: false, branchId: '' },
    });
    expect(result.current.step).toBe(4);
    rerender({ ready: true, branchId: 'branch' });
    expect(result.current.step).toBe(4);
    rerender({ ready: true, branchId: '' });
    expect(result.current.step).toBe(1);
});

test('«Дальше» moves one step and reports it; «Назад» goes back', () => {
    const onStepChange = jest.fn();
    const { result } = renderHook(() => useBookingSteps({ ...all, onStepChange, initialStep: 2 }));
    act(() => result.current.goNext());
    expect(result.current.step).toBe(3);
    expect(onStepChange).toHaveBeenLastCalledWith(3);
    act(() => { result.current.goPrev(); });
    expect(result.current.step).toBe(2);
});

test('«Изменить» goes back only, keeping the later choices', () => {
    const { result } = renderHook(() => useBookingSteps({ ...all, initialStep: 5 }));
    expect(result.current.step).toBe(5);
    act(() => result.current.goToStep(3));
    expect(result.current.step).toBe(3);
    act(() => result.current.goToStep(5));
    expect(result.current.step).toBe(3);
    expect(result.current.canGoNext).toBe(true);
});

test('auto-advance skips a step only from the step it was started on', () => {
    const { result } = renderHook(() => useBookingSteps({ ...all, initialStep: 2 }));
    act(() => result.current.goForward(3, 4));
    expect(result.current.step).toBe(2);
    act(() => result.current.goForward(2, 4));
    expect(result.current.step).toBe(4);
});

test('a forward move waiting for its choice is clamped until the choice arrives', () => {
    const { result, rerender } = renderHook(({ staffReady }) => useBookingSteps({ ...all, staffReady, slotReady: false, initialStep: 3 }), {
        initialProps: { staffReady: false },
    });
    act(() => result.current.goForward(3, 4));
    expect(result.current.step).toBe(3);
    rerender({ staffReady: true });
    expect(result.current.step).toBe(4);
});
