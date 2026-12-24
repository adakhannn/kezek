import { getBookingRequestHeaders } from '@/lib/bookingRequestClient';
import {
    createQuickHoldBooking,
    QuickHoldClientError,
} from '@/lib/quickHoldClient';

jest.mock('@/lib/bookingRequestClient', () => ({
    acknowledgeBookingRequest: jest.fn().mockResolvedValue(undefined),
    getBookingRequestHeaders: jest.fn().mockResolvedValue({ 'Idempotency-Key': '11111111-1111-4111-8111-111111111111' }),
}));

describe('quickHoldClient', () => {
    it('returns booking id from standardized success response', async () => {
        const fetchImpl = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                ok: true,
                data: {
                    booking_id: 'booking-123',
                    confirmed: true,
                },
            }),
        });

        await expect(
            createQuickHoldBooking(
                {
                    biz_id: '11111111-1111-4111-8111-111111111111',
                    branch_id: '22222222-2222-4222-8222-222222222222',
                    service_id: '33333333-3333-4333-8333-333333333333',
                    staff_id: '44444444-4444-4444-8444-444444444444',
                    start_at: '2026-03-21T10:00:00Z',
                },
                { fetchImpl: fetchImpl as unknown as typeof fetch },
            ),
        ).resolves.toEqual({ bookingId: 'booking-123' });
    });

    it('«Любой мастер»: another master for the same time is the same attempt; a chosen master is a part of it', async () => {
        const fetchImpl = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { booking_id: 'booking-123', confirmed: true } }) });
        const visit = { biz_id: 'biz', branch_id: 'branch', service_id: 'service', start_at: '2026-03-21T10:00:00Z' };
        jest.mocked(getBookingRequestHeaders).mockClear();
        for (const staff_id of ['first', 'second']) await createQuickHoldBooking({ ...visit, staff_id, any_staff: true, client_phone: '+996555123456' }, { fetchImpl: fetchImpl as unknown as typeof fetch });
        await createQuickHoldBooking({ ...visit, staff_id: 'first' }, { fetchImpl: fetchImpl as unknown as typeof fetch });
        expect(jest.mocked(getBookingRequestHeaders).mock.calls).toEqual([
            [{ ...visit, any_staff: true }, false], [{ ...visit, any_staff: true }, false], [{ ...visit, staff_id: 'first' }, false],
        ]);
        // The master shown goes with the request all the same: the database tries that one first.
        expect(fetchImpl.mock.calls.map(([, init]) => JSON.parse(init.body).staff_id)).toEqual(['first', 'second', 'first']);
    });

    it('returns booking id from direct top-level payload', async () => {
        const fetchImpl = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                ok: true,
                booking_id: 'booking-top-level',
                confirmed: true,
            }),
        });

        await expect(
            createQuickHoldBooking(
                {
                    biz_id: '11111111-1111-4111-8111-111111111111',
                    branch_id: '22222222-2222-4222-8222-222222222222',
                    service_id: '33333333-3333-4333-8333-333333333333',
                    staff_id: '44444444-4444-4444-8444-444444444444',
                    start_at: '2026-03-21T10:00:00Z',
                },
                { fetchImpl: fetchImpl as unknown as typeof fetch },
            ),
        ).resolves.toEqual({ bookingId: 'booking-top-level' });
    });

    it('throws structured error for failed response', async () => {
        const fetchImpl = jest.fn().mockResolvedValue({
            ok: false,
            status: 400,
            json: async () => ({
                ok: false,
                error: 'validation',
                message: 'Branch not found or inactive',
                details: { kind: 'BRANCH_NOT_FOUND_OR_INACTIVE' },
            }),
        });

        await expect(
            createQuickHoldBooking(
                {
                    biz_id: '11111111-1111-4111-8111-111111111111',
                    branch_id: '22222222-2222-4222-8222-222222222222',
                    service_id: '33333333-3333-4333-8333-333333333333',
                    staff_id: '44444444-4444-4444-8444-444444444444',
                    start_at: '2026-03-21T10:00:00Z',
                },
                { fetchImpl: fetchImpl as unknown as typeof fetch },
            ),
        ).rejects.toMatchObject<QuickHoldClientError>({
            name: 'QuickHoldClientError',
            message: 'Branch not found or inactive',
            status: 400,
            details: { kind: 'BRANCH_NOT_FOUND_OR_INACTIVE' },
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
            createQuickHoldBooking(
                {
                    biz_id: '11111111-1111-4111-8111-111111111111',
                    branch_id: '22222222-2222-4222-8222-222222222222',
                    service_id: '33333333-3333-4333-8333-333333333333',
                    staff_id: '44444444-4444-4444-8444-444444444444',
                    start_at: '2026-03-21T10:00:00Z',
                },
                { fetchImpl: fetchImpl as unknown as typeof fetch },
            ),
        ).rejects.toMatchObject<QuickHoldClientError>({
            message: 'conflict',
            status: 409,
            code: 'conflict',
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
            createQuickHoldBooking(
                {
                    biz_id: '11111111-1111-4111-8111-111111111111',
                    branch_id: '22222222-2222-4222-8222-222222222222',
                    service_id: '33333333-3333-4333-8333-333333333333',
                    staff_id: '44444444-4444-4444-8444-444444444444',
                    start_at: '2026-03-21T10:00:00Z',
                },
                { fetchImpl: fetchImpl as unknown as typeof fetch },
            ),
        ).rejects.toMatchObject<QuickHoldClientError>({
            message: 'Failed to create booking',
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
            createQuickHoldBooking(
                {
                    biz_id: '11111111-1111-4111-8111-111111111111',
                    branch_id: '22222222-2222-4222-8222-222222222222',
                    service_id: '33333333-3333-4333-8333-333333333333',
                    staff_id: '44444444-4444-4444-8444-444444444444',
                    start_at: '2026-03-21T10:00:00Z',
                },
                { fetchImpl: fetchImpl as unknown as typeof fetch },
            ),
        ).rejects.toThrow('Booking confirmation is unavailable; retry the same request');
    });
});
