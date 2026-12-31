/**
 * Booking limits shared by the website and the app. The database enforces them
 * (supabase/migrations/20261201090000_guest_booking_limits.sql for guests, 20261231920000_booking_whatsapp_and_ai_limits.sql for accounts);
 * these values only shape the UI.
 */

/** A client or guest books at most this many days ahead (booking_horizon_days() in SQL). */
export const BOOKING_HORIZON_DAYS = 60;

/**
 * API error codes of the booking limits and of the number a booking needs (20261231670000), with the UI dictionary key of
 * each (ru/ky/en, web and app).
 */
export const BOOKING_LIMIT_ERROR_KEYS = {
    guest_phone_business_limit: 'booking.error.guestPhoneBusinessLimit',
    guest_phone_daily_limit: 'booking.error.guestPhoneDailyLimit',
    guest_business_daily_limit: 'booking.error.guestBusinessDailyLimit',
    client_business_limit: 'booking.error.clientBusinessLimit',
    client_daily_limit: 'booking.error.clientDailyLimit',
    booking_too_far_ahead: 'booking.error.tooFarAhead',
    invalid_guest_phone: 'booking.error.guestPhoneInvalid',
    client_phone_required: 'booking.error.clientPhoneRequired',
    invalid_client_phone: 'booking.error.guestPhoneInvalid',
} as const;

export type BookingLimitErrorCode = keyof typeof BOOKING_LIMIT_ERROR_KEYS;

/** The dictionary key for an API error code of a booking limit, or null for any other code. */
export function bookingLimitErrorKey(code: unknown): (typeof BOOKING_LIMIT_ERROR_KEYS)[BookingLimitErrorCode] | null {
    return typeof code === 'string' && Object.prototype.hasOwnProperty.call(BOOKING_LIMIT_ERROR_KEYS, code)
        ? BOOKING_LIMIT_ERROR_KEYS[code as BookingLimitErrorCode]
        : null;
}
