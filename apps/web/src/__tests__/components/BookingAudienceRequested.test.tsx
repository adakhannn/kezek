/** @jest-environment jsdom */
import { renderHook } from '@testing-library/react';
import type { ReadonlyURLSearchParams } from 'next/navigation';

import { useBookingSelectionState } from '@/app/b/[slug]/hooks/useBookingSelectionState';
import type { Branch, Service, Staff } from '@/app/b/[slug]/types';

// «Для кого» (docs/AUDIENCE_SPLIT.md): a service requested by a link («Повторить запись», a shared link)
// or restored after sign-in is kept even when it is for the other side. The side filters the salon page;
// the booking flow (direction C) books the services it was given.
const services: Service[] = [
    { id: 'beard', name_ru: 'Борода', branch_id: 'branch-1', duration_min: 30, audience: 'men' },
    { id: 'nails', name_ru: 'Маникюр', branch_id: 'branch-1', duration_min: 45, audience: 'women' },
    { id: 'cut', name_ru: 'Стрижка', branch_id: 'branch-1', duration_min: 30, audience: 'all' },
];
const staff: Staff[] = [{ id: 'staff-1', full_name: 'Test', branch_id: 'branch-1', rating_score: null }];
const branches: Branch[] = [{ id: 'branch-1', name: 'Test', rating_score: null }];
const params = (query: string) => new URLSearchParams(query) as ReadonlyURLSearchParams;

/** The wiring of view.tsx: the selection validates against every service, whatever the side. */
function useBookingServices(query: string) {
    return useBookingSelectionState({ bizId: 'biz-1', bizTz: 'Asia/Bishkek', branches, services, staff, searchParams: params(query) });
}

beforeEach(() => window.localStorage.clear());

test('a ?service= of the other side is kept', () => {
    const { result } = renderHook(() => useBookingServices('branch=branch-1&service=beard'));
    expect(result.current.serviceIds).toEqual(['beard']);
});

test('a selection restored after sign-in keeps its other-side service', () => {
    window.localStorage.setItem('booking_state_biz-1', JSON.stringify({ branchId: 'branch-1', serviceIds: ['nails'] }));
    const { result } = renderHook(() => useBookingServices(''));
    expect(result.current.serviceIds).toEqual(['nails']);
});

test('an unknown requested id is still dropped', () => {
    const { result } = renderHook(() => useBookingServices('branch=branch-1&service=ghost'));
    expect(result.current.serviceIds).toEqual([]);
});
