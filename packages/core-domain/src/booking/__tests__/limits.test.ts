import { readFileSync } from 'node:fs';
import path from 'node:path';

import { BOOKING_HORIZON_DAYS, BOOKING_LIMIT_ERROR_KEYS, bookingLimitErrorKey } from '../limits';

describe('booking limits for the UI', () => {
    test('the horizon is the one the database enforces', () => {
        const migration = readFileSync(
            path.join(__dirname, '../../../../../supabase/migrations/20261201090000_guest_booking_limits.sql'),
            'utf8',
        );
        expect(migration).toMatch(new RegExp(`as \\$\\$ select ${BOOKING_HORIZON_DAYS} \\$\\$`));
    });

    test('maps each limit code to its dictionary key and nothing else', () => {
        for (const [code, key] of Object.entries(BOOKING_LIMIT_ERROR_KEYS)) {
            expect(bookingLimitErrorKey(code)).toBe(key);
        }
        expect(bookingLimitErrorKey('client_business_limit')).toBe('booking.error.clientBusinessLimit');
        expect(bookingLimitErrorKey('booking_slot_unavailable')).toBeNull();
        expect(bookingLimitErrorKey('toString')).toBeNull();
        expect(bookingLimitErrorKey(undefined)).toBeNull();
    });
});
