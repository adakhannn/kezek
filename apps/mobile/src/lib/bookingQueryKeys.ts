import type { QueryClient } from '@tanstack/react-query';

/**
 * One place for the react-query keys of everything that shows bookings (audit M1, M2).
 * Each screen builds its key from here; after any create, cancel, move or status change the
 * caller runs `invalidateBookingEverywhere`, so every tab (the visit on the home, the cabinet,
 * the dashboard, the business lists and calendar, the master's day) reads the booking again.
 */
export const bookingKeys = {
    /** One booking's card (client and master). */
    detail: (bookingId: string) => ['booking', bookingId] as const,
    /** Client cabinet list. */
    clientList: (userId: string | null | undefined) => ['bookings', userId] as const,
    /** Client home: the client's own bookings, and under them the nearest one in detail. */
    home: (userId: string | null | undefined) => ['home-bookings', userId] as const,
    /** Owner/administrator dashboard list. */
    managerList: (userId: string | null | undefined, bizId: string | null, scope: string) =>
        ['manager-bookings', userId, bizId, scope] as const,
};

/**
 * Key roots of every query whose answer changes when a booking does. Invalidating a root marks
 * all its variants stale; only the mounted ones fetch at once, the rest on their next mount.
 */
export const BOOKING_QUERY_ROOTS = [
    // Client
    'booking',
    'bookings',
    'home-bookings',
    'client-day-bookings',
    'slots',
    'reschedule-slots',
    'booking-history',
    // Master
    'staff-bookings',
    'staff-booking-slots',
    'staff-queue',
    // «Готово» puts the service into the open shift by itself (docs/WALK_IN_QUEUE.md §17).
    'staff-finance',
    'staff-shifts-stats',
    // Business
    'manager-bookings',
    'manage-bookings-list',
    'manage-calendar-day',
    'manage-calendar-elsewhere',
    'manage-booking-details',
    'manage-desk-slots',
    'manage-overview',
    'bookings-to-decide',
    'cancel-requests',
    'reception-queue',
    // «Пришёл» can take a visit from the client's package.
    'manage-visit-sold',
    'manage-packages-finance',
] as const;

type Invalidator = Pick<QueryClient, 'invalidateQueries'>;

/** After a booking was created, cancelled, moved or changed status anywhere in the app. */
export function invalidateBookingEverywhere(queryClient: Invalidator): Promise<void> {
    return Promise.all(
        BOOKING_QUERY_ROOTS.map((root) => queryClient.invalidateQueries({ queryKey: [root] })),
    ).then(() => undefined);
}
