import { POST } from '@/app/api/staff/[id]/dismiss/route';
import {
    createMockRequest,
    createMockSupabase,
    createTableMock,
    expectBusinessScoped,
    expectErrorResponse,
    expectSuccessResponse,
} from '../testHelpers';

import { getBizContextForManagers } from '@/lib/authBiz';
import { checkResourceBelongsToBiz } from '@/lib/dbHelpers';
import { getRouteParamRequired } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('@/lib/authBiz', () => ({
    getBizContextForManagers: jest.fn(),
}));

jest.mock('@/lib/supabaseService', () => ({
    getServiceClient: jest.fn(),
}));

jest.mock('@/lib/routeParams', () => ({
    getRouteParamRequired: jest.fn(),
}));

jest.mock('@/lib/dbHelpers', () => ({
    checkResourceBelongsToBiz: jest.fn(),
}));

describe('/api/staff/[id]/dismiss', () => {
    const mockAdmin = createMockSupabase();
    const staffId = '11111111-1111-4111-8111-111111111111';
    const bizId = '22222222-2222-4222-8222-222222222222';
    const actorId = '44444444-4444-4444-8444-444444444444';
    const ownerId = '55555555-5555-4555-8555-555555555555';
    const userId = '33333333-3333-4333-8333-333333333333';

    beforeEach(() => {
        jest.clearAllMocks();
        (getBizContextForManagers as jest.Mock).mockResolvedValue({
            bizId, userId: actorId, supabase: { rpc: jest.fn().mockResolvedValue({ data: false, error: null }) },
        });
        (getServiceClient as jest.Mock).mockReturnValue(mockAdmin);
        (getRouteParamRequired as jest.Mock).mockResolvedValue(staffId);
    });

    test('returns 404 when staff member is not found', async () => {
        (checkResourceBelongsToBiz as jest.Mock).mockResolvedValue({
            data: null,
            error: 'Resource not found',
        });

        const req = createMockRequest(`http://localhost/api/staff/${staffId}/dismiss`, { method: 'POST' });
        const res = await POST(req, { params: { id: staffId } });

        await expectErrorResponse(res, 404, 'STAFF_NOT_FOUND');
    });

    // CI-04: a recording client, so the test checks that every read and write stays in this business.
    const card = (user_id: string | null) => (checkResourceBelongsToBiz as jest.Mock).mockResolvedValue({
        data: { id: staffId, biz_id: bizId, user_id, is_active: true, full_name: 'Test Staff' },
        error: null,
    });
    const database = (overrides: Parameters<typeof createTableMock>[0] = {}) => {
        const admin = createTableMock({
            businesses: { data: { owner_id: ownerId } },
            bookings: { count: 0 },
            staff: {},
            branch_admins: { data: [] },
            user_roles: { data: [] },
            roles: (query) => {
                const keys = query.calls.find(([method]) => method === 'in')?.[2] as string[] | undefined;
                return { data: keys ? keys.map((key) => ({ id: `role-${key}` })) : { id: 'role-client' } };
            },
            ...overrides,
        });
        (getServiceClient as jest.Mock).mockReturnValue(admin);
        return admin;
    };
    const dismiss = () => POST(createMockRequest(`http://localhost/api/staff/${staffId}/dismiss`, { method: 'POST' }), { params: { id: staffId } });

    test('returns 409 when staff member has future bookings', async () => {
        card(userId);
        database({ bookings: { count: 3 } });

        await expectErrorResponse(await dismiss(), 409, 'HAS_FUTURE_BOOKINGS');
    });

    test('dismisses staff member and demotes linked user to client', async () => {
        card(userId);
        const admin = database();

        const data = await expectSuccessResponse(await dismiss(), 200);

        expect(data.ok).toBe(true);
        expectBusinessScoped(admin, 'bookings', bizId);
        expectBusinessScoped(admin, 'staff', bizId);
        // Removing the named roles and adding the client role touch this business's rows only.
        expectBusinessScoped(admin, 'user_roles', bizId);
        const deleted = admin.queries.filter((query) => query.calls.some(([method]) => method === 'delete'))
            .map((query) => query.calls.find(([method]) => method === 'in')?.[2]);
        expect(deleted).toEqual([['role-admin', 'role-manager'], ['role-staff']]);
        expect(admin.queries.find((query) => query.calls.some(([method]) => method === 'upsert'))?.calls)
            .toContainEqual(['upsert', { user_id: userId, biz_id: bizId, role_id: 'role-client' }, { onConflict: 'user_id,role_id,biz_key' }]);
    });

    test('a manager cannot dismiss a branch administrator: 403 in words, no writes', async () => {
        card(userId);
        const admin = database({ branch_admins: { data: [{ branch_id: 'branch' }] } });

        const response = await dismiss();

        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ error: 'forbidden', message: expect.stringContaining('только владелец') });
        expect(admin.queries.flatMap((query) => query.calls.map(([method]) => method)).filter((method) => ['update', 'delete', 'upsert'].includes(String(method)))).toEqual([]);
    });

    test('dismisses staff member without linked user role updates', async () => {
        card(null);
        const admin = database();

        const data = await expectSuccessResponse(await dismiss(), 200);

        expect(data.ok).toBe(true);
        expect(admin.queries.map((query) => query.table)).toEqual(['bookings', 'staff']);
    });
});
