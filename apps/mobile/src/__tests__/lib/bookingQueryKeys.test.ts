import { QueryClient } from '@tanstack/react-query';
import * as fs from 'fs';
import * as path from 'path';

import { BOOKING_QUERY_ROOTS, bookingKeys, invalidateBookingEverywhere } from '../../lib/bookingQueryKeys';

describe('invalidateBookingEverywhere (audit M1, M2)', () => {
    test('marks every booking list stale: home, cabinet, dashboard, business lists, master day', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const keys = [
            bookingKeys.home('user-1'),
            bookingKeys.clientList('user-1'),
            bookingKeys.managerList('user-1', 'biz-1', 'today'),
            bookingKeys.detail('booking-1'),
            ['manage-bookings-list', 'biz-1'],
            ['manage-calendar-day', 'biz-1', '2026-12-21'],
            ['staff-bookings', 'staff-1'],
            ['slots', 'biz-1'],
            ['bookings-to-decide', 'biz-1'],
        ];
        for (const key of keys) client.setQueryData(key, { cached: true });
        client.setQueryData(['profile', 'user-1'], { cached: true });

        await invalidateBookingEverywhere(client);

        for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
        // Queries that do not show bookings stay fresh.
        expect(client.getQueryState(['profile', 'user-1'])?.isInvalidated).toBe(false);
        client.clear();
    });

    test('the factory keys start with a root that is invalidated', () => {
        for (const key of [bookingKeys.home('u'), bookingKeys.clientList('u'), bookingKeys.managerList('u', 'b', 's'), bookingKeys.detail('x')]) {
            expect(BOOKING_QUERY_ROOTS).toContain(key[0]);
        }
    });

    test('booking actions use the one function instead of their own key lists', () => {
        const src = path.join(__dirname, '../../');
        const files = [
            'hooks/useConfirmBooking.ts',
            'screens/bookingDetails/useBookingDetailsData.ts',
            'screens/dashboard/useDashboardScreenData.ts',
            'screens/manage/bookings/BookingsListTab.tsx',
            'screens/manage/bookings/ManageBookingDetailsScreen.tsx',
            'screens/manage/bookings/QuickDeskTab.tsx',
            'screens/StaffCreateBookingScreen.tsx',
            'components/bookingCancelRequests.ts',
        ];
        for (const file of files) {
            const text = fs.readFileSync(path.join(src, file), 'utf8');
            expect(text).toContain('invalidateBookingEverywhere(queryClient)');
        }
    });
});
