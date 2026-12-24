import { getBookingRequestHeaders } from '@/lib/bookingRequestClient';
import {
    createGuestBookingRequest,
    QuickBookGuestClientError,
} from '@/lib/quickBookGuestClient';

jest.mock('@/lib/bookingRequestClient', () => ({
    acknowledgeBookingRequest: jest.fn().mockResolvedValue(undefined),
    getBookingRequestHeaders: jest.fn().mockResolvedValue({
        'Idempotency-Key': '11111111-1111-4111-8111-111111111111',
        'X-Booking-Client-Token': 'a'.repeat(64),
    }),
}));

describe('quickBookGuestClient', () => {
    it('returns booking id from standardized success response', async () => {
        const fetchImpl = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                ok: true,
                data: {
                    booking_id: 'guest-booking-123',
                    confirmed: true,
                },
            }),
        });

        await expect(
            createGuestBookingRequest(
                {
                    biz_id: '11111111-1111-4111-8111-111111111111',
                    branch_id: '22222222-2222-4222-8222-222222222222',
                    service_id: '33333333-3333-4333-8333-333333333333',
                    staff_id: '44444444-4444-4444-8444-444444444444',
                    start_at: '2026-03-21T10:00:00Z',
                    client_name: 'Ada',
                    client_phone: '+996555000111',
                    client_email: 'ada@example.com',
                },
                { fetchImpl: fetchImpl as unknown as typeof fetch },
            ),
        ).resolves.toEqual({ bookingId: 'guest-booking-123' });
    });

    it('«Любой мастер»: another master for the same time is the same attempt', async () => {
        const fetchImpl = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { booking_id: 'guest-booking-123', confirmed: true } }) });
        const visit = { biz_id: 'biz', branch_id: 'branch', service_id: 'service', start_at: '2026-03-21T10:00:00Z', client_name: 'Ada', client_phone: '+996555000111' };
        jest.mocked(getBookingRequestHeaders).mockClear();
        for (const staff_id of ['first', 'second']) await createGuestBookingRequest({ ...visit, staff_id, any_staff: true }, { fetchImpl: fetchImpl as unknown as typeof fetch });
        const attempts = jest.mocked(getBookingRequestHeaders).mock.calls.map(([attempt]) => attempt);
        expect(attempts[0]).toEqual(expect.objectContaining({ any_staff: true, start_at: visit.start_at, client_phone: visit.client_phone }));
        expect(attempts[0]).not.toHaveProperty('staff_id');
        expect(attempts[1]).toEqual(attempts[0]);
    });

    it('returns booking id from direct top-level payload', async () => {
        const fetchImpl = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                ok: true,
                booking_id: 'guest-top-level',
                confirmed: true,
            }),
        });

        await expect(
            createGuestBookingRequest(
                {
                    biz_id: '11111111-1111-4111-8111-111111111111',
                    branch_id: '22222222-2222-4222-8222-222222222222',
                    service_id: '33333333-3333-4333-8333-333333333333',
                    staff_id: '44444444-4444-4444-8444-444444444444',
                    start_at: '2026-03-21T10:00:00Z',
                    client_name: 'Ada',
                    client_phone: '+996555000111',
                    client_email: 'ada@example.com',
                },
                { fetchImpl: fetchImpl as unknown as typeof fetch },
            ),
        ).resolves.toEqual({ bookingId: 'guest-top-level' });
    });

    it('throws structured error for failed response', async () => {
        const fetchImpl = jest.fn().mockResolvedValue({
            ok: false,
            status: 400,
            json: async () => ({
                ok: false,
                error: 'validation',
                message: 'Time slot is already booked',
                details: { code: 'rpc' },
            }),
        });

        await expect(
            createGuestBookingRequest(
                {
                    biz_id: '11111111-1111-4111-8111-111111111111',
                    branch_id: '22222222-2222-4222-8222-222222222222',
                    service_id: '33333333-3333-4333-8333-333333333333',
                    staff_id: '44444444-4444-4444-8444-444444444444',
                    start_at: '2026-03-21T10:00:00Z',
                    client_name: 'Ada',
                    client_phone: '+996555000111',
                    client_email: 'ada@example.com',
                },
                { fetchImpl: fetchImpl as unknown as typeof fetch },
            ),
        ).rejects.toMatchObject<QuickBookGuestClientError>({
            name: 'QuickBookGuestClientError',
            message: 'Time slot is already booked',
            status: 400,
            details: { code: 'rpc' },
        });
    });

    it('falls back to error code when failed response has no message', async () => {
        const fetchImpl = jest.fn().mockResolvedValue({
            ok: false,
            status: 409,
            json: async () => ({
                ok: false,
                error: 'conflict',
            }),
        });

        await expect(
            createGuestBookingRequest(
                {
                    biz_id: '11111111-1111-4111-8111-111111111111',
                    branch_id: '22222222-2222-4222-8222-222222222222',
                    service_id: '33333333-3333-4333-8333-333333333333',
                    staff_id: '44444444-4444-4444-8444-444444444444',
                    start_at: '2026-03-21T10:00:00Z',
                    client_name: 'Ada',
                    client_phone: '+996555000111',
                    client_email: 'ada@example.com',
                },
                { fetchImpl: fetchImpl as unknown as typeof fetch },
            ),
        ).rejects.toMatchObject<QuickBookGuestClientError>({
            message: 'conflict',
            status: 409,
        });
    });

    it('falls back to default message when response body json is invalid', async () => {
        const fetchImpl = jest.fn().mockResolvedValue({
            ok: false,
            status: 500,
            json: async () => {
                throw new Error('invalid json');
            },
        });

        await expect(
            createGuestBookingRequest(
                {
                    biz_id: '11111111-1111-4111-8111-111111111111',
                    branch_id: '22222222-2222-4222-8222-222222222222',
                    service_id: '33333333-3333-4333-8333-333333333333',
                    staff_id: '44444444-4444-4444-8444-444444444444',
                    start_at: '2026-03-21T10:00:00Z',
                    client_name: 'Ada',
                    client_phone: '+996555000111',
                    client_email: 'ada@example.com',
                },
                { fetchImpl: fetchImpl as unknown as typeof fetch },
            ),
        ).rejects.toMatchObject<QuickBookGuestClientError>({
            message: 'Failed to create guest booking',
            status: 500,
        });
    });

    it('throws if success response has no booking id', async () => {
        const fetchImpl = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                ok: true,
                data: {
                    confirmed: true,
                },
            }),
        });

        await expect(
            createGuestBookingRequest(
                {
                    biz_id: '11111111-1111-4111-8111-111111111111',
                    branch_id: '22222222-2222-4222-8222-222222222222',
                    service_id: '33333333-3333-4333-8333-333333333333',
                    staff_id: '44444444-4444-4444-8444-444444444444',
                    start_at: '2026-03-21T10:00:00Z',
                    client_name: 'Ada',
                    client_phone: '+996555000111',
                    client_email: 'ada@example.com',
                },
                { fetchImpl: fetchImpl as unknown as typeof fetch },
            ),
        ).rejects.toThrow('Booking confirmation is unavailable; retry the same request');
    });
});

describe('quickBookGuestClient error code', () => {
    it('keeps the API error code for the booking flow', async () => {
        const fetchImpl = jest.fn().mockResolvedValue({
            ok: false,
            status: 429,
            json: async () => ({ ok: false, error: 'guest_phone_daily_limit', message: 'text' }),
        });
        const failure = await createGuestBookingRequest({
            biz_id: 'b', branch_id: 'br', service_id: 's', staff_id: 'st', start_at: '2035-01-01T10:00:00Z',
            client_name: 'Guest', client_phone: '+996555000111',
        }, { fetchImpl }).catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(QuickBookGuestClientError);
        expect(failure).toMatchObject({ status: 429, code: 'guest_phone_daily_limit', message: 'text' });
    });
});

describe('quickBookGuestClient Turnstile token', () => {
    const input = {
        biz_id: 'b', branch_id: 'br', service_id: 's', staff_id: 'st', start_at: '2035-01-01T10:00:00Z',
        client_name: 'Guest', client_phone: '+996555000111',
    };
    const ok = () => jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { booking_id: 'id', confirmed: true } }) });

    it('sends the widget token as X-Turnstile-Token, outside the payload', async () => {
        const fetchImpl = ok();
        await createGuestBookingRequest(input, { fetchImpl, captchaToken: 'tok' });
        const init = fetchImpl.mock.calls[0][1] as RequestInit;
        expect((init.headers as Record<string, string>)['X-Turnstile-Token']).toBe('tok');
        expect(JSON.parse(init.body as string)).toEqual(input);
    });

    it('sends no captcha header without a token', async () => {
        const fetchImpl = ok();
        await createGuestBookingRequest(input, { fetchImpl, captchaToken: null });
        expect(fetchImpl.mock.calls[0][1].headers).not.toHaveProperty('X-Turnstile-Token');
    });
});
