/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react';
import { ru } from 'date-fns/locale/ru';
import type { ReadonlyURLSearchParams } from 'next/navigation';

import { useBookingFlowDerived } from '@/app/b/[slug]/hooks/useBookingFlowDerived';
import { useBookingSelectionState } from '@/app/b/[slug]/hooks/useBookingSelectionState';
import type { Branch, Service, Staff } from '@/app/b/[slug]/types';

const services: Service[] = [
    { id: 'service-1', name_ru: 'Test', branch_id: 'branch-1', duration_min: 60, price_from: 300, price_to: 500 },
    { id: 'service-2', name_ru: 'Second', branch_id: 'branch-1', duration_min: 30, price_from: 200 },
];
const staff: Staff[] = [{ id: 'staff-1', full_name: 'Test', branch_id: 'branch-1', review_avg: null, review_count: 0 }];
const branches: Branch[] = [
    { id: 'branch-1', name: 'Test', review_avg: null, review_count: 0 },
    { id: 'branch-2', name: 'Other', review_avg: null, review_count: 0 },
];
const urlParams = new URLSearchParams('branch=branch-1&day=2026-10-12&staff=staff-1&service=service-1') as ReadonlyURLSearchParams;

function useRestoredBooking(params: ReadonlyURLSearchParams = urlParams, branchList: Branch[] = branches) {
    const selection = useBookingSelectionState({ bizId: 'biz-1', bizTz: 'Asia/Bishkek', branches: branchList, services, staff, searchParams: params });
    const derived = useBookingFlowDerived({ ...selection, businessTz: 'Asia/Bishkek', dateLocale: ru, services, staff });
    return { ...selection, ...derived };
}

beforeEach(() => window.localStorage.clear());

test('keeps the URL choice and derives the visit from it', () => {
    const { result } = renderHook(() => useRestoredBooking());
    expect(result.current.branchId).toBe('branch-1');
    expect(result.current.serviceIds).toEqual(['service-1']);
    expect(result.current.staffId).toBe('staff-1');
    expect(result.current.dayStr).toBe('2026-10-12');
    expect(result.current.totalDuration).toBe(60);
    expect(result.current.totalPriceFrom).toBe(300);
    expect(result.current.totalPriceTo).toBe(500);
    expect(result.current.staffCurrent?.id).toBe('staff-1');
});

test('the chosen services keep the order they were picked in', () => {
    const params = new URLSearchParams('branch=branch-1&service=service-2&service=service-1') as ReadonlyURLSearchParams;
    const { result } = renderHook(() => useRestoredBooking(params));
    expect(result.current.selectedServices.map((service) => service.id)).toEqual(['service-2', 'service-1']);
    expect(result.current.totalDuration).toBe(90);
});

test('restores the selection and the chosen time saved before sign-in, once', () => {
    window.localStorage.setItem('booking_state_biz-1', JSON.stringify({
        branchId: 'branch-1', day: '2026-10-12', staffId: 'staff-1', serviceIds: ['service-1'],
        slotStartAt: '2026-10-12T04:00:00.000Z', slotStaffId: 'staff-1', note: 'Длинные волосы', noteAt: Date.now() - 5 * 60_000,
    }));
    const { result } = renderHook(() => useRestoredBooking(new URLSearchParams() as ReadonlyURLSearchParams));
    expect(result.current.serviceIds).toEqual(['service-1']);
    expect(result.current.selectedServices).toEqual([services[0]]);
    expect(result.current.restoredSlot).toEqual({ startAt: '2026-10-12T04:00:00.000Z', staffId: 'staff-1' });
    expect(result.current.restoredNote).toBe('Длинные волосы');
    expect(window.localStorage.getItem('booking_state_biz-1')).toBeNull();
});

test.each([['two hours old', Date.now() - 2 * 60 * 60_000], ['without a time', undefined]])('a wish %s is not shown to whoever opens the salon now', (_name, noteAt) => {
    window.localStorage.setItem('booking_state_biz-1', JSON.stringify({ branchId: 'branch-1', serviceIds: ['service-1'], note: 'Длинные волосы', noteAt }));
    const { result } = renderHook(() => useRestoredBooking(new URLSearchParams() as ReadonlyURLSearchParams));
    expect(result.current.serviceIds).toEqual(['service-1']);
    expect(result.current.restoredNote).toBeNull();
    expect(window.localStorage.getItem('booking_state_biz-1')).toBeNull();
});

test('a saved time of an unknown master is not restored', () => {
    window.localStorage.setItem('booking_state_biz-1', JSON.stringify({
        branchId: 'branch-1', serviceIds: ['service-1'], slotStartAt: '2026-10-12T04:00:00.000Z', slotStaffId: 'gone',
    }));
    const { result } = renderHook(() => useRestoredBooking(new URLSearchParams() as ReadonlyURLSearchParams));
    expect(result.current.restoredSlot).toBeNull();
    expect(result.current.restoredNote).toBeNull();
});

test('a day change keeps the master and the services (the day is chosen last)', () => {
    const { result } = renderHook(() => useRestoredBooking());
    act(() => result.current.setDay(new Date('2026-10-14T00:00:00+06:00')));
    expect(result.current.dayStr).toBe('2026-10-14');
    expect(result.current.staffId).toBe('staff-1');
    expect(result.current.serviceIds).toEqual(['service-1']);
});

test('clears the old staff and services when the user chooses another branch after restoration', () => {
    const { result } = renderHook(() => useRestoredBooking());
    act(() => result.current.setBranchId('branch-2'));
    expect(result.current.branchId).toBe('branch-2');
    expect(result.current.staffId).toBe('');
    expect(result.current.serviceIds).toEqual([]);
    expect(result.current.dayStr).toBe('2026-10-12');
});

test('does not erase a restored choice when selecting the same branch', () => {
    const { result } = renderHook(() => useRestoredBooking());
    act(() => result.current.setBranchId('branch-1'));
    expect(result.current.staffId).toBe('staff-1');
    expect(result.current.serviceIds).toEqual(['service-1']);
});

test('a salon with one branch has it chosen, with the link services and master kept', () => {
    const params = new URLSearchParams('staff=staff-1&service=service-1') as ReadonlyURLSearchParams;
    const { result } = renderHook(() => useRestoredBooking(params, [branches[0]]));
    expect(result.current.branchId).toBe('branch-1');
    expect(result.current.serviceIds).toEqual(['service-1']);
    expect(result.current.staffId).toBe('staff-1');
});

test('with several branches and no link nothing is chosen for the client', () => {
    const { result } = renderHook(() => useRestoredBooking(new URLSearchParams() as ReadonlyURLSearchParams));
    expect(result.current.branchId).toBe('');
});
