import { fmtErr, isAnswerLost, isBookingLimitError } from '@/app/b/[slug]/utils';
import { bookingEn } from '@/app/_components/i18n/dictionaries/booking.en';

// The fallback text of t('key', 'Текст'), as without a dictionary.
const russian = (_key: string, fallback?: string) => fallback ?? _key;

describe('fmtErr on the public booking page', () => {
    it('shows clients the message without database details, hints or codes', () => {
        const text = fmtErr({
            message: 'Не удалось создать запись',
            details: 'Key (staff_id, time_range) conflicts with existing key',
            hint: 'Check the no_overlap constraint',
            code: '23P01',
        }, russian);

        expect(text).toBe('Не удалось создать запись');
        expect(text).not.toMatch(/Details|Hint|Code|no_overlap|23P01/);
    });

    it('keeps the friendly texts for known business errors', () => {
        expect(fmtErr({ code: 'booking_slot_unavailable', message: 'x' }, russian)).toBe('Это время уже занято. Выберите другое.');
        expect(fmtErr({ message: 'staff is not assigned to branch' }, russian)).toContain('работает в другом филиале');
    });

    it('shows the known business errors in the UI language', () => {
        const english = (key: string) => (bookingEn as Record<string, string>)[key];
        expect(fmtErr({ message: 'staff is not assigned to branch' }, english)).toBe(bookingEn['booking.error.masterNotAssigned']);
    });
});

describe('no answer about the booking', () => {
    const english = (key: string) => (bookingEn as Record<string, string>)[key];
    // The visit may be booked: «not booked» would be untrue, and the raw text means nothing to a client.
    it.each([
        ['the connection broke', new TypeError('Failed to fetch')],
        ['a gateway gave up', { status: 504, message: 'Failed to create booking' }],
        ['the server failed on the way', { status: 500, code: 'internal', message: 'Internal server error' }],
        ['a success that says nothing of the visit', { status: 200, message: 'Booking confirmation is unavailable; retry the same request' }],
    ])('%s: said so, and that the same press makes no second booking', (_what, error) => {
        expect(isAnswerLost(error)).toBe(true);
        expect(fmtErr(error, english)).toBe(bookingEn['booking.error.noAnswer']);
    });

    it('an answer of the server keeps its own words; a foreign refusal is a technical one', () => {
        const refused = { status: 503, code: 'service_unavailable', message: 'The booking was not made.' };
        expect(isAnswerLost(refused)).toBe(false);
        expect(fmtErr(refused, english)).toBe('The booking was not made.');
        const firewall = { status: 403, message: '403' };
        expect(isAnswerLost(firewall)).toBe(false);
        expect(fmtErr(firewall, english)).toBe(bookingEn['booking.error.technical']);
    });
});

describe('fmtErr and the booking limits', () => {
    const english = (key: string) => (bookingEn as Record<string, string>)[key];
    it.each([
        ['guest_phone_business_limit', 'booking.error.guestPhoneBusinessLimit'],
        ['guest_phone_daily_limit', 'booking.error.guestPhoneDailyLimit'],
        ['guest_business_daily_limit', 'booking.error.guestBusinessDailyLimit'],
        ['client_business_limit', 'booking.error.clientBusinessLimit'],
        ['client_daily_limit', 'booking.error.clientDailyLimit'],
        ['booking_too_far_ahead', 'booking.error.tooFarAhead'],
        ['invalid_guest_phone', 'booking.error.guestPhoneInvalid'],
        ['client_phone_required', 'booking.error.clientPhoneRequired'],
        ['invalid_client_phone', 'booking.error.guestPhoneInvalid'],
    ] as const)('shows %s in the page language, whatever the server text', (code, key) => {
        expect(fmtErr({ code, message: 'GUEST_RAW_SQL_TEXT' }, english)).toBe(bookingEn[key]);
    });
    it('treats only the limit codes as expected refusals', () => {
        expect(isBookingLimitError({ code: 'guest_phone_daily_limit' })).toBe(true);
        expect(isBookingLimitError({ code: 'client_business_limit' })).toBe(true);
        expect(isBookingLimitError({ code: 'booking_slot_unavailable' })).toBe(false);
        expect(isBookingLimitError(new Error('x'))).toBe(false);
    });
});
