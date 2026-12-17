import { runBookingCancelRoute } from '@/lib/bookingCancelRouteService';
import { dispatchBookingNotification } from '@/lib/bookingNotificationDispatch';

jest.mock('@/lib/bookingNotificationDispatch', () => ({ dispatchBookingNotification: jest.fn() }));

jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));

jest.mock('@/lib/authBiz', () => ({
    getBizContextForManagers: jest.fn(),
}));

jest.mock('@/lib/authCheck', () => ({
    checkBookingBelongsToBusiness: jest.fn(),
}));

jest.mock('@/lib/serverCancelBookingService', () => ({
    runServerCancelBooking: jest.fn(),
}));

import { getBizContextForManagers } from '@/lib/authBiz';
import { checkBookingBelongsToBusiness } from '@/lib/authCheck';
import { runServerCancelBooking } from '@/lib/serverCancelBookingService';
import { getServiceClient } from '@/lib/supabaseService';

const businessCancel = jest.fn();
const readBooking = jest.fn();
const REASON = { reason_code: 'master_unavailable' } as const;

describe('bookingCancelRouteService', () => {
    const mockSupabase = {
        auth: {
            getUser: jest.fn(),
        },
        from: jest.fn(),
    };

    beforeEach(() => {
        jest.clearAllMocks();
        businessCancel.mockReset().mockResolvedValue({ data: { changed: true, already_cancelled: false }, error: null });
        jest.mocked(getServiceClient).mockReturnValue({ rpc: businessCancel, from: readBooking } as never);
    });

    test('returns not_found when booking does not exist', async () => {
        readBooking.mockReturnValue({
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockResolvedValue({
                data: null,
                error: null,
            }),
        });
        mockSupabase.auth.getUser.mockResolvedValue({
            data: { user: { id: 'user-1' } },
            error: null,
        });

        const result = await runBookingCancelRoute({
            supabase: mockSupabase as never,
            bookingId: 'booking-1',
        });

        expect(result).toEqual({
            ok: false,
            status: 404,
            error: 'not_found',
            message: 'Бронирование не найдено',
        });
    });

    test('a failed read is a failure, not «no such booking»', async () => {
        const failure = { message: 'connection lost' };
        readBooking.mockReturnValue({ select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), maybeSingle: jest.fn().mockResolvedValue({ data: null, error: failure }) });
        mockSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
        await expect(runBookingCancelRoute({ supabase: mockSupabase as never, bookingId: 'booking-1' })).rejects.toBe(failure);
    });

    test('cancels client owned booking and sends notify callback', async () => {
        readBooking.mockReturnValue({
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockResolvedValue({
                data: {
                    id: 'booking-1',
                    client_id: 'user-1',
                    status: 'confirmed',
                },
                error: null,
            }),
        });
        mockSupabase.auth.getUser.mockResolvedValue({
            data: { user: { id: 'user-1' } },
            error: null,
        });

        (runServerCancelBooking as jest.Mock).mockImplementation(async (deps) => {
            await deps.notify?.({ bookingId: 'booking-1', type: 'cancel' });
        });

        const result = await runBookingCancelRoute({
            supabase: mockSupabase as never,
            bookingId: 'booking-1',
        });

        expect(result).toEqual({ ok: true });
        expect(runServerCancelBooking).toHaveBeenCalledWith(
            expect.objectContaining({
                supabase: mockSupabase,
                clientId: 'user-1',
                notify: expect.any(Function),
            }),
            'booking-1',
        );
        expect(dispatchBookingNotification).toHaveBeenCalledWith(mockSupabase, 'booking-1', 'cancel');
    });

    test('allows manager access when booking belongs to manager business', async () => {
        readBooking.mockReturnValue({
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockResolvedValue({
                data: {
                    id: 'booking-1',
                    client_id: 'client-1',
                    biz_id: 'biz-1',
                    status: 'confirmed',
                },
                error: null,
            }),
        });
        mockSupabase.auth.getUser.mockResolvedValue({
            data: { user: { id: 'manager-1' } },
            error: null,
        });
        (getBizContextForManagers as jest.Mock).mockResolvedValue({ bizId: 'biz-1' });
        (checkBookingBelongsToBusiness as jest.Mock).mockResolvedValue({ belongs: true });

        const result = await runBookingCancelRoute({
            supabase: mockSupabase as never,
            bookingId: 'booking-1',
            reason: { reason_code: 'other', reason_text: 'Отключили воду' },
            reasonRequired: true,
        });

        expect(result).toEqual({ ok: true });
        expect(businessCancel).toHaveBeenCalledWith('cancel_booking_by_business', {
            p_booking_id: 'booking-1', p_biz_id: 'biz-1', p_actor_id: 'manager-1', p_reason_code: 'other', p_reason_text: 'Отключили воду',
        });
        // The trigger of the status change queues the messages: the client's direct path is not used.
        expect(runServerCancelBooking).not.toHaveBeenCalled();
        expect(getBizContextForManagers).toHaveBeenCalled();
        expect(checkBookingBelongsToBusiness).toHaveBeenCalledWith('booking-1', 'biz-1');
    });

    describe('explicit management check (the app\'s Bearer caller, O1)', () => {
        const bookingOf = (bizId: string | null) => readBooking.mockReturnValue({
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'booking-1', client_id: 'client-1', biz_id: bizId, status: 'confirmed' }, error: null }),
        });

        beforeEach(() => {
            mockSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'manager-1' } }, error: null });
        });

        test('a manager of the booking\'s business cancels without the cookie business context', async () => {
            bookingOf('biz-2');
            const isBusinessManager = jest.fn().mockResolvedValue(true);
            const result = await runBookingCancelRoute({ supabase: mockSupabase as never, bookingId: 'booking-1', isBusinessManager, reason: REASON });
            expect(result).toEqual({ ok: true });
            expect(isBusinessManager).toHaveBeenCalledWith('manager-1', 'biz-2');
            expect(getBizContextForManagers).not.toHaveBeenCalled();
            expect(businessCancel).toHaveBeenCalledWith('cancel_booking_by_business', {
                p_booking_id: 'booking-1', p_biz_id: 'biz-2', p_actor_id: 'manager-1', p_reason_code: 'master_unavailable',
            });
        });

        test('no reason: refused where the caller must ask for it, recorded as not stated for an installed app', async () => {
            bookingOf('biz-2');
            const request = { supabase: mockSupabase as never, bookingId: 'booking-1', isBusinessManager: jest.fn().mockResolvedValue(true) };
            expect(await runBookingCancelRoute({ ...request, reasonRequired: true })).toMatchObject({ ok: false, status: 400, error: 'cancel_reason_required' });
            expect(businessCancel).not.toHaveBeenCalled();
            expect(await runBookingCancelRoute(request)).toEqual({ ok: true });
            expect(businessCancel).toHaveBeenCalledWith('cancel_booking_by_business', { p_booking_id: 'booking-1', p_biz_id: 'biz-2', p_actor_id: 'manager-1' });
        });

        test('cancelled meanwhile is a success; a refusal of the command is told, an unknown failure is thrown', async () => {
            bookingOf('biz-2');
            const request = { supabase: mockSupabase as never, bookingId: 'booking-1', isBusinessManager: jest.fn().mockResolvedValue(true), reason: REASON };
            businessCancel.mockResolvedValueOnce({ data: { changed: false, already_cancelled: true }, error: null });
            expect(await runBookingCancelRoute(request)).toEqual({ ok: true, alreadyCancelled: true });
            businessCancel.mockResolvedValueOnce({ data: null, error: { message: 'BOOKING_FINANCIAL_REVERSAL_REQUIRED' } });
            expect(await runBookingCancelRoute(request)).toMatchObject({ ok: false, status: 409 });
            const failure = { message: 'connection lost' };
            businessCancel.mockResolvedValueOnce({ data: null, error: failure });
            await expect(runBookingCancelRoute(request)).rejects.toBe(failure);
        });

        test('someone else\'s booking does not exist for the caller, and nothing is cancelled', async () => {
            bookingOf('biz-2');
            businessCancel.mockResolvedValue({ data: null, error: { message: 'BOOKING_FORBIDDEN' } });
            const result = await runBookingCancelRoute({ supabase: mockSupabase as never, bookingId: 'booking-1', isBusinessManager: jest.fn().mockResolvedValue(false) });
            expect(result).toMatchObject({ ok: false, status: 404, error: 'not_found' });
            expect(businessCancel.mock.calls.map(([name]) => name)).toEqual(['booking_history']);
            expect(runServerCancelBooking).not.toHaveBeenCalled();
        });

        test('a master whom the owner lets cancel: the database says so, and the reason is required even from the app', async () => {
            bookingOf('biz-2');
            const request = { supabase: mockSupabase as never, bookingId: 'booking-1', isBusinessManager: jest.fn().mockResolvedValue(false) };
            const history = (can_cancel: boolean) => ({ data: { created_at: '2026-12-16T05:00:00Z', events: [], actions: { can_cancel } }, error: null });
            businessCancel.mockResolvedValueOnce(history(true));
            expect(await runBookingCancelRoute(request)).toMatchObject({ ok: false, status: 400, error: 'cancel_reason_required' });
            businessCancel.mockClear();
            businessCancel.mockResolvedValueOnce(history(true));
            expect(await runBookingCancelRoute({ ...request, reason: REASON })).toEqual({ ok: true });
            expect(businessCancel.mock.calls).toEqual([
                ['booking_history', { p_booking_id: 'booking-1', p_actor_id: 'manager-1' }],
                ['cancel_booking_by_business', { p_booking_id: 'booking-1', p_biz_id: 'biz-2', p_actor_id: 'manager-1', p_reason_code: 'master_unavailable' }],
            ]);
            businessCancel.mockClear();
            businessCancel.mockResolvedValueOnce(history(false));
            expect(await runBookingCancelRoute({ ...request, reason: REASON })).toMatchObject({ ok: false, status: 403 });
            expect(businessCancel).toHaveBeenCalledTimes(1);
        });

        test('a booking without a business is nobody\'s to cancel but its client\'s', async () => {
            bookingOf(null);
            const isBusinessManager = jest.fn();
            businessCancel.mockResolvedValue({ data: null, error: { message: 'BOOKING_FORBIDDEN' } });
            const result = await runBookingCancelRoute({ supabase: mockSupabase as never, bookingId: 'booking-1', isBusinessManager });
            expect(result).toMatchObject({ ok: false, status: 404 });
            expect(isBusinessManager).not.toHaveBeenCalled();
        });
    });
});
