import {
    runCancelMobileBookingHttp,
    runGetMobileBookingDetailsHttp,
    runListMobileBookingsHttp,
} from '@/lib/mobileBookingsHttpService';

jest.mock('@/lib/mobileBookingAuthService', () => ({
    resolveMobileBookingAuth: jest.fn(),
}));

jest.mock('@/lib/mobileBookingsService', () => ({
    listMobileBookings: jest.fn(),
    getMobileBookingDetails: jest.fn(),
    cancelMobileBooking: jest.fn(),
    parseMobileBookingsPage: jest.requireActual('@/lib/mobileBookingsService').parseMobileBookingsPage,
}));

jest.mock('@/lib/businessManagerAccess', () => ({
    managerAccessToBusiness: jest.fn(),
}));

jest.mock('@/lib/supabaseHelpers', () => ({
    createSupabaseServerClient: jest.fn(),
    createSupabaseAdminClient: jest.fn(() => ({ kind: 'admin' })),
    createSupabaseAnonClient: jest.fn(() => ({ kind: 'anon' })),
}));

jest.mock('@/lib/rebookCandidates', () => ({
    resolveRebookPresets: jest.fn(),
}));

jest.mock('@/lib/apiErrorHandler', () => ({
    ...jest.requireActual('@/lib/apiErrorHandler'),
    reportDatabaseError: jest.fn(() => 'reported'),
}));

jest.mock('@/lib/routeParams', () => ({
    getRouteParamUuid: jest.fn(),
}));

import { resolveMobileBookingAuth } from '@/lib/mobileBookingAuthService';
import { managerAccessToBusiness } from '@/lib/businessManagerAccess';
import { cancelMobileBooking, getMobileBookingDetails, listMobileBookings } from '@/lib/mobileBookingsService';
import { getRouteParamUuid } from '@/lib/routeParams';
import { reportDatabaseError } from '@/lib/apiErrorHandler';
import { resolveRebookPresets } from '@/lib/rebookCandidates';

describe('mobileBookingsHttpService', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('lists mobile bookings after auth resolution', async () => {
        (resolveMobileBookingAuth as jest.Mock).mockResolvedValue({
            ok: true,
            client: { from: jest.fn() },
            user: { id: 'user-1' },
        });
        (listMobileBookings as jest.Mock).mockResolvedValue({
            ok: true,
            data: [{ id: 'booking-1' }],
        });

        const response = await runListMobileBookingsHttp(new Request('http://localhost/api/mobile/bookings'));
        const body = await response.json();

        expect(listMobileBookings).toHaveBeenCalledWith({
            client: { from: expect.any(Function) },
            userId: 'user-1',
            limit: 50,
            offset: 0,
            resolveRebook: expect.any(Function),
        });
        expect(response.status).toBe(200);
        expect(body.data).toEqual([{ id: 'booking-1' }]);
    });

    test('loads mobile booking details after auth + route param resolution', async () => {
        (resolveMobileBookingAuth as jest.Mock).mockResolvedValue({
            ok: true,
            client: { from: jest.fn() },
            user: { id: 'user-1' },
        });
        (getRouteParamUuid as jest.Mock).mockResolvedValue('booking-1');
        (getMobileBookingDetails as jest.Mock).mockResolvedValue({
            ok: true,
            data: { id: 'booking-1' },
        });

        const response = await runGetMobileBookingDetailsHttp(
            new Request('http://localhost/api/mobile/bookings/booking-1'),
            { params: { id: 'booking-1' } },
        );
        const body = await response.json();

        expect(getMobileBookingDetails).toHaveBeenCalledWith({
            client: { from: expect.any(Function) },
            userId: 'user-1',
            bookingId: 'booking-1',
            readCancellation: expect.any(Function),
            readMove: expect.any(Function),
            readDayClosed: expect.any(Function),
            isBusinessManager: expect.any(Function),
            resolveRebook: expect.any(Function),
        });
        expect(response.status).toBe(200);
        expect(body.data).toEqual({ id: 'booking-1' });
    });

    test('B11: passes the page parameters and returns the page info', async () => {
        (resolveMobileBookingAuth as jest.Mock).mockResolvedValue({ ok: true, client: { from: jest.fn() }, user: { id: 'user-1' } });
        (listMobileBookings as jest.Mock).mockResolvedValue({
            ok: true,
            data: [],
            page: { offset: 20, limit: 20, has_more: false, next_offset: null },
        });

        const response = await runListMobileBookingsHttp(new Request('http://localhost/api/mobile/bookings?limit=20&offset=20'));
        const body = await response.json();

        expect(listMobileBookings).toHaveBeenCalledWith(expect.objectContaining({ limit: 20, offset: 20 }));
        expect(body.page).toEqual({ offset: 20, limit: 20, has_more: false, next_offset: null });
    });

    test('B1: the manager check asks businessManagerAccess for the caller in the booking’s business', async () => {
        (resolveMobileBookingAuth as jest.Mock).mockResolvedValue({ ok: true, client: { from: jest.fn() }, user: { id: 'manager-1' } });
        (getRouteParamUuid as jest.Mock).mockResolvedValue('booking-1');
        (getMobileBookingDetails as jest.Mock).mockImplementation(async ({ isBusinessManager }) => ({
            ok: true,
            data: { id: 'booking-1', viewer_role: (await isBusinessManager('biz-1')) ? 'manager' : 'none' },
        }));
        (managerAccessToBusiness as jest.Mock).mockResolvedValue('manager');

        const response = await runGetMobileBookingDetailsHttp(new Request('http://localhost/api/mobile/bookings/booking-1'), {});
        const body = await response.json();

        expect(managerAccessToBusiness).toHaveBeenCalledWith({ kind: 'admin' }, 'manager-1', 'biz-1');
        expect(body.data.viewer_role).toBe('manager');

        (managerAccessToBusiness as jest.Mock).mockResolvedValue('none');
        const denied = await (await runGetMobileBookingDetailsHttp(new Request('http://localhost/api/mobile/bookings/booking-1'), {})).json();
        expect(denied.data.viewer_role).toBe('none');
    });

    test('cancels mobile booking after auth + route param resolution', async () => {
        (resolveMobileBookingAuth as jest.Mock).mockResolvedValue({
            ok: true,
            client: { from: jest.fn() },
            user: { id: 'user-1' },
        });
        (getRouteParamUuid as jest.Mock).mockResolvedValue('booking-1');
        (cancelMobileBooking as jest.Mock).mockResolvedValue({
            ok: true,
        });

        const response = await runCancelMobileBookingHttp(
            new Request('http://localhost/api/mobile/bookings/booking-1', { method: 'POST' }),
            { params: { id: 'booking-1' } },
        );
        const body = await response.json();

        expect(cancelMobileBooking).toHaveBeenCalledWith({
            client: { from: expect.any(Function) },
            userId: 'user-1',
            bookingId: 'booking-1',
        });
        expect(response.status).toBe(200);
        expect(body.data).toEqual({ alreadyCancelled: false });
    });

    test('rebook: the resolver reads the public catalog once with the anon client; a failed read is reported and yields null', async () => {
        (resolveMobileBookingAuth as jest.Mock).mockResolvedValue({ ok: true, client: { from: jest.fn() }, user: { id: 'user-1' } });
        (listMobileBookings as jest.Mock).mockResolvedValue({ ok: true, data: [], page: { offset: 0, limit: 50, has_more: false, next_offset: null } });
        await runListMobileBookingsHttp(new Request('http://localhost/api/mobile/bookings'));
        const { resolveRebook } = (listMobileBookings as jest.Mock).mock.calls[0][0];
        const visits = [{ bookingId: 'b1' }];

        const presets = new Map([['b1', null]]);
        (resolveRebookPresets as jest.Mock).mockResolvedValueOnce({ ok: true, presets });
        await expect(resolveRebook(visits)).resolves.toBe(presets);
        expect(resolveRebookPresets).toHaveBeenCalledWith({ kind: 'anon' }, visits);

        (resolveRebookPresets as jest.Mock).mockResolvedValueOnce({ ok: false, error: { message: 'boom' } });
        await expect(resolveRebook(visits)).resolves.toBeNull();
        expect(reportDatabaseError).toHaveBeenCalledWith('MobileBookingsRebook', { message: 'boom' });
    });
});
