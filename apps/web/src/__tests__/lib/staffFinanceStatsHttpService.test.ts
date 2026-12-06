import { runStaffFinanceStatsHttp } from '@/lib/staffFinanceStatsHttpService';

jest.mock('@/lib/withManagerAndStaffContext', () => ({
    withManagerAndStaffContext: jest.fn(),
}));

jest.mock('@/lib/staffFinanceStatsService', () => ({
    runStaffFinanceStats: jest.fn(),
}));

jest.mock('@/lib/authBiz', () => ({
    getStaffContextForRequest: jest.fn(),
    getBizContextForManagers: jest.fn(),
}));

jest.mock('@/lib/routeParams', () => ({
    getRouteParamUuid: jest.fn(),
}));

jest.mock('@/lib/supabaseService', () => ({
    getServiceClient: jest.fn(),
}));

import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { BizAccessError } from '@/lib/authDiagnostics';
import { getRouteParamUuid } from '@/lib/routeParams';
import { runStaffFinanceStats } from '@/lib/staffFinanceStatsService';
import { getServiceClient } from '@/lib/supabaseService';
import { withManagerAndStaffContext } from '@/lib/withManagerAndStaffContext';

describe('staffFinanceStatsHttpService', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // By default the caller is not a manager (a master's Bearer token).
        (getBizContextForManagers as jest.Mock).mockRejectedValue(new BizAccessError('NO_BIZ_ACCESS'));
    });

    test('delegates through manager/staff context and returns success response', async () => {
        (withManagerAndStaffContext as jest.Mock).mockImplementation(
            async (_req, _context, _options, handler) =>
                handler({
                    admin: { from: jest.fn() },
                    bizId: 'biz-1',
                    staffId: 'staff-1',
                    staff: { id: 'staff-1', biz_id: 'biz-1', full_name: 'Ada' },
                }),
        );
        (runStaffFinanceStats as jest.Mock).mockResolvedValue({
            ok: true,
            stats: { shiftsCount: 1 },
        });

        const response = await runStaffFinanceStatsHttp(
            new Request('http://localhost/api/dashboard/staff/staff-1/finance/stats'),
            { params: { id: 'staff-1' } },
        );
        const body = await response.json();

        expect(runStaffFinanceStats).toHaveBeenCalledWith({
            req: expect.any(Request),
            admin: { from: expect.any(Function) },
            bizId: 'biz-1',
            staffId: 'staff-1',
            staff: { id: 'staff-1', biz_id: 'biz-1', full_name: 'Ada' },
        });
        expect(response.status).toBe(200);
        expect(body.data.stats).toEqual({ shiftsCount: 1 });
    });

    test('maps service validation errors to api response', async () => {
        (withManagerAndStaffContext as jest.Mock).mockImplementation(
            async (_req, _context, _options, handler) =>
                handler({
                    admin: { from: jest.fn() },
                    bizId: 'biz-1',
                    staffId: 'staff-1',
                    staff: { id: 'staff-1', biz_id: 'biz-1', full_name: 'Ada' },
                }),
        );
        (runStaffFinanceStats as jest.Mock).mockResolvedValue({
            ok: false,
            status: 400,
            error: 'validation',
            message: 'bad period',
        });

        const response = await runStaffFinanceStatsHttp(
            new Request('http://localhost/api/dashboard/staff/staff-1/finance/stats'),
            { params: { id: 'staff-1' } },
        );
        const body = await response.json();

        expect(response.status).toBe(400);
        expect(body.error).toBe('validation');
    });

    test('allows bearer-authenticated staff to load only their own stats', async () => {
        const admin = {
            from: jest.fn().mockReturnValue({
                select: jest.fn().mockReturnThis(),
                eq: jest.fn().mockReturnThis(),
                maybeSingle: jest.fn().mockResolvedValue({
                    data: { id: 'staff-1', biz_id: 'biz-1', full_name: 'Ada' },
                    error: null,
                }),
            }),
        };
        (getRouteParamUuid as jest.Mock).mockResolvedValue('staff-1');
        (getStaffContextForRequest as jest.Mock).mockResolvedValue({
            supabase: { auth: { getUser: jest.fn() } },
            userId: 'user-1',
            staffId: 'staff-1',
            bizId: 'biz-1',
            branchId: null,
        });
        (getServiceClient as jest.Mock).mockReturnValue(admin);
        (runStaffFinanceStats as jest.Mock).mockResolvedValue({
            ok: true,
            stats: { shiftsCount: 2 },
        });

        const response = await runStaffFinanceStatsHttp(
            new Request('http://localhost/api/dashboard/staff/staff-1/finance/stats', {
                headers: { authorization: 'Bearer token' },
            }),
            { params: { id: 'staff-1' } },
        );
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(body.data.stats).toEqual({ shiftsCount: 2 });
        expect(runStaffFinanceStats).toHaveBeenCalledWith(
            expect.objectContaining({
                admin,
                bizId: 'biz-1',
                staffId: 'staff-1',
                staff: { full_name: 'Ada' },
            }),
        );
        expect(withManagerAndStaffContext).not.toHaveBeenCalled();
    });

    test('rejects bearer-authenticated staff requesting another staff id', async () => {
        (getRouteParamUuid as jest.Mock).mockResolvedValue('staff-2');
        (getStaffContextForRequest as jest.Mock).mockResolvedValue({
            supabase: {},
            userId: 'user-1',
            staffId: 'staff-1',
            bizId: 'biz-1',
            branchId: null,
        });

        const response = await runStaffFinanceStatsHttp(
            new Request('http://localhost/api/dashboard/staff/staff-2/finance/stats', {
                headers: { authorization: 'Bearer token' },
            }),
            { params: { id: 'staff-2' } },
        );
        const body = await response.json();

        expect(response.status).toBe(403);
        expect(body.error).toBe('forbidden');
        expect(runStaffFinanceStats).not.toHaveBeenCalled();
    });

    describe('Bearer callers who manage the business (the owner app)', () => {
        const staffRow = (data: unknown) => {
            const query = { select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), maybeSingle: jest.fn().mockResolvedValue({ data, error: null }) };
            return { query, admin: { from: jest.fn().mockReturnValue(query) } };
        };
        const managerHandler = () => (withManagerAndStaffContext as jest.Mock).mockImplementation(
            async (_req, _context, _options, handler) => handler({
                admin: { from: jest.fn() }, bizId: 'biz-1', staffId: 'staff-2',
                staff: { id: 'staff-2', biz_id: 'biz-1', full_name: 'Bek' },
            }),
        );
        const bearerGet = () => runStaffFinanceStatsHttp(
            new Request('http://localhost/api/dashboard/staff/staff-2/finance/stats', { headers: { authorization: 'Bearer token' } }),
            { params: { id: 'staff-2' } },
        );

        test.each([['owner', 'owner-user'], ['manager', 'manager-user']])('a %s with a Bearer token reads a master of their business', async (_role, userId) => {
            const { admin, query } = staffRow({ id: 'staff-2' });
            (getRouteParamUuid as jest.Mock).mockResolvedValue('staff-2');
            (getBizContextForManagers as jest.Mock).mockResolvedValue({ supabase: {}, userId, bizId: 'biz-1' });
            (getServiceClient as jest.Mock).mockReturnValue(admin);
            managerHandler();
            (runStaffFinanceStats as jest.Mock).mockResolvedValue({ ok: true, stats: { shiftsCount: 3 } });

            const response = await bearerGet();

            expect(response.status).toBe(200);
            expect((await response.json()).data.stats).toEqual({ shiftsCount: 3 });
            expect(query.eq).toHaveBeenCalledWith('id', 'staff-2');
            expect(query.eq).toHaveBeenCalledWith('biz_id', 'biz-1');
            expect(withManagerAndStaffContext).toHaveBeenCalled();
            expect(getStaffContextForRequest).not.toHaveBeenCalled();
        });

        test('a manager of another business is treated as a master: another card is refused', async () => {
            const { admin } = staffRow(null);
            (getRouteParamUuid as jest.Mock).mockResolvedValue('staff-2');
            (getBizContextForManagers as jest.Mock).mockResolvedValue({ supabase: {}, userId: 'manager-user', bizId: 'biz-9' });
            (getServiceClient as jest.Mock).mockReturnValue(admin);
            (getStaffContextForRequest as jest.Mock).mockResolvedValue({ supabase: {}, userId: 'manager-user', staffId: 'staff-7', bizId: 'biz-9', branchId: null });

            const response = await bearerGet();

            expect(response.status).toBe(403);
            expect(withManagerAndStaffContext).not.toHaveBeenCalled();
            expect(runStaffFinanceStats).not.toHaveBeenCalled();
        });

        test('a master with a Bearer token cannot read another master', async () => {
            (getRouteParamUuid as jest.Mock).mockResolvedValue('staff-2');
            (getStaffContextForRequest as jest.Mock).mockResolvedValue({ supabase: {}, userId: 'master-user', staffId: 'staff-1', bizId: 'biz-1', branchId: null });

            const response = await bearerGet();

            expect(response.status).toBe(403);
            expect(withManagerAndStaffContext).not.toHaveBeenCalled();
            expect(runStaffFinanceStats).not.toHaveBeenCalled();
        });
    });
});
