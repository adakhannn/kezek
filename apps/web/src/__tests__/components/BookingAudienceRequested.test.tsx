/** @jest-environment jsdom */
import { renderHook } from '@testing-library/react';
import type { ReadonlyURLSearchParams } from 'next/navigation';

import { visibleBookingServices } from '@/app/b/[slug]/bookingAudience';
import { useBookingSelectionState } from '@/app/b/[slug]/hooks/useBookingSelectionState';
import type { Branch, Service, Staff } from '@/app/b/[slug]/types';

// «Для кого» (docs/AUDIENCE_SPLIT.md): a service requested by a link («Повторить запись», a shared link)
// or restored after sign-in is kept even when it is for the other side; the rest follows the side.
const services: Service[] = [
    { id: 'beard', name_ru: 'Борода', branch_id: 'branch-1', duration_min: 30, audience: 'men' },
    { id: 'nails', name_ru: 'Маникюр', branch_id: 'branch-1', duration_min: 45, audience: 'women' },
    { id: 'cut', name_ru: 'Стрижка', branch_id: 'branch-1', duration_min: 30, audience: 'all' },
];
const staff: Staff[] = [{ id: 'staff-1', full_name: 'Test', branch_id: 'branch-1', rating_score: null }];
const branches: Branch[] = [{ id: 'branch-1', name: 'Test', rating_score: null }];
const params = (query: string) => new URLSearchParams(query) as ReadonlyURLSearchParams;

/** The wiring of view.tsx: the selection validates against every service, the list follows the side. */
function useBookingServices(query: string, audience: 'women' | 'men' | null) {
    const selection = useBookingSelectionState({ bizId: 'biz-1', bizTz: 'Asia/Bishkek', branches, services, staff, searchParams: params(query) });
    return { serviceIds: selection.serviceIds, visible: visibleBookingServices(services, audience, selection.serviceIds).map((s) => s.id) };
}

beforeEach(() => window.localStorage.clear());

test('a ?service= of the other side is kept and listed', () => {
    const { result } = renderHook(() => useBookingServices('branch=branch-1&service=beard', 'women'));
    expect(result.current.serviceIds).toEqual(['beard']);
    expect(result.current.visible).toEqual(['beard', 'nails', 'cut']);
});

test('a selection restored after sign-in keeps its other-side service', () => {
    window.localStorage.setItem('booking_state_biz-1', JSON.stringify({ branchId: 'branch-1', serviceIds: ['nails'] }));
    const { result } = renderHook(() => useBookingServices('', 'men'));
    expect(result.current.serviceIds).toEqual(['nails']);
    expect(result.current.visible).toEqual(['beard', 'nails', 'cut']);
});

test('without a requested service the list follows the side; without a side it shows everything', () => {
    expect(visibleBookingServices(services, 'women', []).map((s) => s.id)).toEqual(['nails', 'cut']);
    expect(visibleBookingServices(services, 'men', []).map((s) => s.id)).toEqual(['beard', 'cut']);
    expect(visibleBookingServices(services, null, []).map((s) => s.id)).toEqual(['beard', 'nails', 'cut']);
});

test('an unknown requested id is still dropped', () => {
    const { result } = renderHook(() => useBookingServices('branch=branch-1&service=ghost', 'women'));
    expect(result.current.serviceIds).toEqual([]);
});
