/** @jest-environment node */
import { runGuestCancelHttp } from '@/lib/guestCancelHttpService';
import { checkRateLimit } from '@/lib/rateLimit';

const mockRpc = jest.fn();
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: () => ({ rpc: mockRpc }) }));
jest.mock('@/lib/rateLimit', () => ({
    checkRateLimit: jest.fn(),
    rateLimitDeniedResponse: () => new Response(JSON.stringify({ ok: false, error: 'rate_limit' }), { status: 429 }),
}));

const ID = '11111111-1111-4111-8111-111111111111';
const ask = (body: unknown, id = ID) => runGuestCancelHttp(
    new Request(`https://kelchi.kg/api/bookings/${id}/guest-cancel`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }),
    { params: Promise.resolve({ id }) },
);

describe('a guest cancels the booking from its page (W-024)', () => {
    beforeEach(() => {
        jest.resetAllMocks();
        mockRpc.mockResolvedValue({ data: { ok: true }, error: null });
        jest.mocked(checkRateLimit).mockResolvedValue({ success: true } as never);
    });

    test('the end of the phone goes to the database, which decides', async () => {
        const response = await ask({ phone_end: ' 0111 ' });
        expect(response.status).toBe(200);
        expect(mockRpc).toHaveBeenCalledWith('cancel_booking_by_guest', { p_booking_id: ID, p_phone_end: '0111' });
    });

    test.each([[{}], [{ phone_end: '111' }], [{ phone_end: 1111 }], [{ phone_end: '....' }], ['not json']])('%j is refused before anything is asked', async (body) => {
        expect((await ask(body)).status).toBe(400);
        expect(mockRpc).not.toHaveBeenCalled();
        expect(checkRateLimit).not.toHaveBeenCalled();
    });

    test('ten tries an hour for one booking, whatever address they come from', async () => {
        jest.mocked(checkRateLimit).mockResolvedValue({ success: false } as never);
        expect((await ask({ phone_end: '0111' })).status).toBe(429);
        expect(checkRateLimit).toHaveBeenCalledWith(expect.anything(), { maxRequests: 10, windowMs: 3_600_000, identifier: ID }, '/api/bookings/[id]/guest-cancel/booking');
        expect(mockRpc).not.toHaveBeenCalled();
    });

    test.each([['BOOKING_PHONE_MISMATCH', 409, 'phone_mismatch'], ['BOOKING_NOT_FOUND', 404, 'not_found'], ['BOOKING_ALREADY_STARTED', 409, 'booking_already_started']])('%s → %i', async (message, status, error) => {
        mockRpc.mockResolvedValue({ data: null, error: { message } });
        const response = await ask({ phone_end: '0111' });
        expect(response.status).toBe(status);
        expect(await response.json()).toMatchObject({ ok: false, error });
    });

    test('an unknown failure of the database is not hidden', async () => {
        mockRpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
        await expect(ask({ phone_end: '0111' })).rejects.toMatchObject({ message: 'boom' });
    });
});
