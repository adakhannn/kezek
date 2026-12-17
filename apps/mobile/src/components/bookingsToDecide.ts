import { useQuery, type QueryClient } from '@tanstack/react-query';
import { NOTHING_TO_DECIDE, readBookingsToDecide, type BookingsToDecide } from '@shared-client/scheduleConflicts';

import { apiRequest } from '../lib/api';

export const bookingsToDecideKey = (bizId: string, staffId?: string) => ['bookings-to-decide', bizId, staffId ?? 'all'] as const;

async function fetchBookingsToDecide(bizId: string, staffId?: string): Promise<BookingsToDecide> {
    const staff = staffId ? `&staff_id=${encodeURIComponent(staffId)}` : '';
    return readBookingsToDecide(await apiRequest(`/api/bookings/to-decide?biz_id=${encodeURIComponent(bizId)}${staff}`));
}

/**
 * «Нужно решить» (docs/EXPLICIT_STAFF_SCHEDULES.md): clients booked on days their master does not work, of the business or
 * of one master. Empty while it loads and on a server without the list. Read on every visit of the screen.
 */
export function useBookingsToDecide(bizId: string | null | undefined, staffId?: string): BookingsToDecide {
    const { data } = useQuery({
        queryKey: bookingsToDecideKey(bizId ?? '', staffId),
        queryFn: () => fetchBookingsToDecide(bizId!, staffId),
        enabled: !!bizId,
        retry: 1,
        staleTime: 30_000,
    });
    return data ?? NOTHING_TO_DECIDE;
}

/** After days are closed or opened again, or a booking is moved or cancelled. */
export function refreshBookingsToDecide(queryClient: QueryClient): void {
    void queryClient.invalidateQueries({ queryKey: ['bookings-to-decide'] });
}
