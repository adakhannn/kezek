/**
 * @jest-environment node
 *
 * POST /booking/[id]/cancel (the booking page form): a database failure answers a stable code and a
 * generic message; the Postgres text stays in the log (security package 3B). Business codes the page
 * relies on (BOOKING_ALREADY_STARTED) keep their own answer.
 */
import { POST } from '@/app/booking/[id]/cancel/route';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock('@/lib/serverCancelBookingService', () => ({ runServerCancelBooking: jest.fn() }));

const { createSupabaseServerClient } = jest.requireMock('@/lib/supabaseHelpers');
const { runServerCancelBooking } = jest.requireMock('@/lib/serverCancelBookingService');
const { logError } = jest.requireMock('@/lib/log');

const BOOKING_ID = '11111111-1111-4111-8111-111111111111';

function signedInClient() {
    const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: { id: BOOKING_ID, status: 'confirmed', client_id: 'user-1' }, error: null }),
    };
    createSupabaseServerClient.mockResolvedValue({
        from: () => query,
        auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
    });
}

const send = () => POST(new Request(`http://localhost/booking/${BOOKING_ID}/cancel`, { method: 'POST' }),
    { params: Promise.resolve({ id: BOOKING_ID }) });

describe('POST /booking/[id]/cancel', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        signedInClient();
    });

    it('does not leak a database error message', async () => {
        const dbError = { code: '42P01', message: 'relation "public.booking_secret" does not exist', details: 'internal detail', hint: 'internal hint' };
        runServerCancelBooking.mockRejectedValue(dbError);

        const response = await send();
        const body = await response.json();

        expect(response.status).toBe(500);
        expect(body).toEqual({ ok: false, error: 'internal', message: 'Внутренняя ошибка сервера' });
        expect(JSON.stringify(body)).not.toMatch(/booking_secret|internal detail|internal hint|42P01/);
        expect(logError).toHaveBeenCalledWith('BookingCancel', 'Failed to cancel booking', dbError);
    });

    it('does not leak an English library error either', async () => {
        runServerCancelBooking.mockRejectedValue(new Error('fetch failed: getaddrinfo ENOTFOUND db.internal'));

        const body = await (await send()).json();

        expect(body).toEqual({ ok: false, error: 'internal', message: 'Внутренняя ошибка сервера' });
    });

    it('keeps the business answer for a booking that has started', async () => {
        runServerCancelBooking.mockRejectedValue(new Error('BOOKING_ALREADY_STARTED'));

        const response = await send();

        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ ok: false, error: 'booking_already_started' });
    });
});
