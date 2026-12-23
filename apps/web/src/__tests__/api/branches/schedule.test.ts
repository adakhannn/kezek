/**
 * Tests for /api/branches/[id]/schedule
 */

import { GET, POST } from '@/app/api/branches/[id]/schedule/route';
import {
    createMockRequest,
    createMockSupabase,
    expectErrorResponse,
    expectSuccessResponse,
    expectBusinessScoped,
    recordQueries,
} from '../testHelpers';

import { getBizContextForManagers } from '@/lib/authBiz';
import { withRateLimit } from '@/lib/rateLimit';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('@/lib/authBiz', () => ({
    getBizContextForManagers: jest.fn(),
}));

jest.mock('@/lib/supabaseService', () => ({
    getServiceClient: jest.fn(),
}));

jest.mock('@/lib/routeParams', () => ({
    getRouteParamUuid: jest.fn(),
}));

jest.mock('@/lib/rateLimit', () => ({
    withRateLimit: jest.fn((req, _config, handler) => handler()),
    RateLimitConfigs: {
        normal: {},
    },
}));

describe('/api/branches/[id]/schedule', () => {
    const mockAdmin = createMockSupabase();
    const db = recordQueries(mockAdmin);
    const branchId = 'branch-uuid';
    const bizId = 'biz-uuid';

    function createBranchLookupQuery(result: { data: unknown; error: unknown }) {
        return {
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockResolvedValue(result),
        };
    }

    function createScheduleSelectQuery(result: { data: unknown; error: unknown }) {
        return {
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            order: jest.fn().mockResolvedValue(result),
        };
    }

    beforeEach(() => {
        jest.clearAllMocks();
        db.queries.length = 0;

        (getBizContextForManagers as jest.Mock).mockResolvedValue({ bizId, userId: 'manager-uuid' });
        (getServiceClient as jest.Mock).mockReturnValue(db.client);
        (getRouteParamUuid as jest.Mock).mockResolvedValue(branchId);
        (withRateLimit as jest.Mock).mockImplementation((req, _config, handler) => handler());
    });

    describe('POST /api/branches/[id]/schedule', () => {
        const save = (schedule: unknown) => POST(
            createMockRequest(`http://localhost/api/branches/${branchId}/schedule`, { method: 'POST', body: { schedule } }),
            { params: { id: branchId } },
        );

        test('returns 400 when the database refuses the hours', async () => {
            mockAdmin.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'SCHEDULE_INVALID' } });
            await expectErrorResponse(await save('not-an-array'), 400);
        });

        test('returns 404 when branch is missing', async () => {
            mockAdmin.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'SCHEDULE_INVALID_BRANCH' } });
            await expectErrorResponse(await save([]), 404);
        });

        test('saves the hours of the business of the signed-in manager with one command', async () => {
            mockAdmin.rpc.mockResolvedValue({ data: null, error: null });
            const schedule = [{ day_of_week: 1, intervals: [{ start: '09:00', end: '18:00' }], breaks: [] }];

            const data = await expectSuccessResponse(await save(schedule), 200);

            expect(data).toHaveProperty('ok', true);
            expect(mockAdmin.rpc).toHaveBeenCalledTimes(1);
            expect(mockAdmin.rpc).toHaveBeenCalledWith('replace_branch_schedule', { p_biz: bizId, p_branch: branchId, p_actor: 'manager-uuid', p_days: schedule });
            expect(mockAdmin.from).not.toHaveBeenCalled();
        });
    });

    describe('GET /api/branches/[id]/schedule', () => {
        test('returns 404 when branch is missing', async () => {
            mockAdmin.from.mockImplementation((table: string) => {
                if (table === 'branches') {
                    return createBranchLookupQuery({
                        data: null,
                        error: null,
                    });
                }

                throw new Error(`Unexpected table: ${table}`);
            });

            const req = createMockRequest(`http://localhost/api/branches/${branchId}/schedule`, {
                method: 'GET',
            });

            const res = await GET(req, { params: { id: branchId } });
            await expectErrorResponse(res, 404);
        });

        test('returns schedule successfully', async () => {
            mockAdmin.from.mockImplementation((table: string) => {
                if (table === 'branches') {
                    return createBranchLookupQuery({
                        data: { id: branchId, biz_id: bizId },
                        error: null,
                    });
                }

                if (table === 'branch_working_hours') {
                    return createScheduleSelectQuery({
                        data: [
                            {
                                day_of_week: 1,
                                intervals: [{ start: '09:00', end: '18:00' }],
                                breaks: [],
                            },
                        ],
                        error: null,
                    });
                }

                throw new Error(`Unexpected table: ${table}`);
            });

            const req = createMockRequest(`http://localhost/api/branches/${branchId}/schedule`, {
                method: 'GET',
            });

            const res = await GET(req, { params: { id: branchId } });
            const data = await expectSuccessResponse(res, 200);

            expect(data).toHaveProperty('ok', true);
            expect(data).toHaveProperty('schedule');
            expectBusinessScoped(db, 'branches', bizId);
            expectBusinessScoped(db, 'branch_working_hours', bizId);
        });
    });
});
