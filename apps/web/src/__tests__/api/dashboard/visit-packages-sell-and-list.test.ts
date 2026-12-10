/**
 * API-тесты: продажа пакета клиенту и список проданных пакетов
 * POST /api/dashboard/clients/[clientId]/visit-packages, GET /api/dashboard/visit-packages
 * Права доступа, валидация, список с фильтрами.
 */

import { POST } from '@/app/api/dashboard/clients/[clientId]/visit-packages/route';
import { GET } from '@/app/api/dashboard/visit-packages/route';
import { createMockRequest, createMockSupabase, expectSuccessResponse, expectErrorResponse, expectBusinessScoped, recordQueries } from '../testHelpers';

import { getBizContextForManagers } from '@/lib/authBiz';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import { getRouteParamUuid } from '@/lib/routeParams';

jest.mock('@/lib/authBiz', () => ({
    getBizContextForManagers: jest.fn(),
}));

jest.mock('@/lib/supabaseHelpers', () => ({
    createSupabaseAdminClient: jest.fn(),
}));

jest.mock('@/lib/routeParams', () => ({
    getRouteParamUuid: jest.fn(),
}));

const validPlanId = '550e8400-e29b-41d4-a716-446655440001';
const validClientId = '550e8400-e29b-41d4-a716-446655440002';

// The services read the business time zone (API-11) before computing dates.
function businessTimeZone(tz: string | null = 'Asia/Bishkek') {
    return {
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        maybeSingle: jest.fn().mockResolvedValue({ data: { tz }, error: null }),
    };
}

describe('POST /api/dashboard/clients/[clientId]/visit-packages', () => {
    const mockAdmin = createMockSupabase();
    const db = recordQueries(mockAdmin);
    const bizId = 'biz-uuid';
    const clientId = validClientId;
    const planId = validPlanId;

    beforeEach(() => {
        jest.clearAllMocks();
        db.queries.length = 0;
        (getBizContextForManagers as jest.Mock).mockResolvedValue({
            supabase: {},
            userId: 'user-uuid',
            bizId,
        });
        (createSupabaseAdminClient as jest.Mock).mockReturnValue(db.client);
        (getRouteParamUuid as jest.Mock).mockResolvedValue(clientId);
    });

    /** rpc: plan access (no tariffs yet: null) and the sale command. */
    function sellRpc(result: { data: unknown; error: unknown }) {
        (mockAdmin.rpc as jest.Mock).mockImplementation(async (fn: string) => (fn === 'sell_visit_package' ? result : { data: null, error: null }));
    }

    test('должен успешно продать пакет клиенту одной SQL-командой', async () => {
        const sold = {
            id: 'sold-pkg-uuid', client_id: clientId, plan_id: planId, remaining_visits: 5, valid_until: '2025-06-01',
            purchased_at: '2024-01-01T12:00:00Z', created_at: '2024-01-01T12:00:00Z', sale_price: 1500, payment_method: 'cash',
            branch_id: '550e8400-e29b-41d4-a716-446655440009', visits_total: 5, kind: 'prepaid',
        };
        sellRpc({ data: { replayed: false, package: sold }, error: null });

        const req = createMockRequest(`http://localhost/api/dashboard/clients/${clientId}/visit-packages`, {
            method: 'POST',
            headers: { 'Idempotency-Key': '550e8400-e29b-41d4-a716-4466554400aa' },
            body: { plan_id: planId, branch_id: '550e8400-e29b-41d4-a716-446655440009', expected_price: 1500, client_phone: '+996 700 000 001' },
        });
        const res = await POST(req, { params: Promise.resolve({ clientId }) });
        const data = await expectSuccessResponse(res, 200);

        expect(data.data.package).toMatchObject({ client_id: clientId, plan_id: planId, remaining_visits: 5, kind: 'prepaid', sale_price: 1500 });
        expect(mockAdmin.rpc).toHaveBeenCalledWith('sell_visit_package', expect.objectContaining({
            p_biz_id: bizId, p_actor_id: 'user-uuid', p_client_id: clientId, p_plan_id: planId,
            p_branch_id: '550e8400-e29b-41d4-a716-446655440009', p_request_id: '550e8400-e29b-41d4-a716-4466554400aa',
            p_check_price: true, p_expected_price: 1500, p_client_phone: '+996 700 000 001',
        }));
    });

    test('должен вернуть 404 если план не найден или клиент не этого бизнеса', async () => {
        sellRpc({ data: null, error: { code: 'P0002', message: 'PACKAGE_CLIENT_NOT_FOUND' } });
        const req = createMockRequest(`http://localhost/api/dashboard/clients/${clientId}/visit-packages`, {
            method: 'POST',
            body: { plan_id: planId },
        });
        const res = await POST(req, { params: Promise.resolve({ clientId }) });
        const json = await expectErrorResponse(res, 404, 'not_found');
        expect(json.details).toEqual({ code: 'PACKAGE_CLIENT_NOT_FOUND' });
    });

    test('должен вернуть 400 если план деактивирован или филиал не выбран', async () => {
        sellRpc({ data: null, error: { code: 'P0001', message: 'PACKAGE_PLAN_INACTIVE' } });
        const make = () => createMockRequest(`http://localhost/api/dashboard/clients/${clientId}/visit-packages`, {
            method: 'POST',
            body: { plan_id: planId },
        });
        await expectErrorResponse(await POST(make(), { params: Promise.resolve({ clientId }) }), 400, 'validation');
        sellRpc({ data: null, error: { code: '22023', message: 'PACKAGE_BRANCH_REQUIRED' } });
        const json = await expectErrorResponse(await POST(make(), { params: Promise.resolve({ clientId }) }), 400, 'validation');
        expect(json.details).toEqual({ code: 'PACKAGE_BRANCH_REQUIRED' });
    });

    test('должен вернуть 409 с новой ценой, если цена плана изменилась', async () => {
        sellRpc({ data: null, error: { code: 'PT409', message: 'PACKAGE_PRICE_CHANGED', details: '2000.00' } });
        const req = createMockRequest(`http://localhost/api/dashboard/clients/${clientId}/visit-packages`, {
            method: 'POST',
            body: { plan_id: planId, expected_price: 1500 },
        });
        const json = await expectErrorResponse(await POST(req, { params: Promise.resolve({ clientId }) }), 409, 'conflict');
        expect(json.details).toEqual({ code: 'PACKAGE_PRICE_CHANGED', price: 2000 });
    });

    test('без тарифа продажа закрыта (403 plan_feature_required)', async () => {
        (mockAdmin.rpc as jest.Mock).mockImplementation(async (fn: string) => (fn === 'business_plan_access'
            ? { data: { launched: true, plan_code: 'start', status: 'active', features: [], limits: { active_staff: 1, branches: 1, whatsapp_monthly: 0 } }, error: null }
            : { data: null, error: { message: 'must not be called' } }));
        const req = createMockRequest(`http://localhost/api/dashboard/clients/${clientId}/visit-packages`, {
            method: 'POST',
            body: { plan_id: planId },
        });
        const res = await POST(req, { params: Promise.resolve({ clientId }) });
        expect(res.status).toBe(403);
        expect(mockAdmin.rpc).not.toHaveBeenCalledWith('sell_visit_package', expect.anything());
    });

    test('должен вернуть 400 при невалидном plan_id (не UUID)', async () => {
        const req = createMockRequest(`http://localhost/api/dashboard/clients/${clientId}/visit-packages`, {
            method: 'POST',
            body: { plan_id: 'not-a-uuid' },
        });
        const res = await POST(req, { params: Promise.resolve({ clientId }) });
        await expectErrorResponse(res, 400, 'validation');
    });

    test('должен вернуть 401 при отсутствии авторизации', async () => {
        const { BizAccessError } = await import('@/lib/authDiagnostics');
        (getBizContextForManagers as jest.Mock).mockRejectedValue(new BizAccessError('NOT_AUTHENTICATED', 'UNAUTHORIZED'));

        const req = createMockRequest(`http://localhost/api/dashboard/clients/${clientId}/visit-packages`, {
            method: 'POST',
            body: { plan_id: planId },
        });
        const res = await POST(req, { params: Promise.resolve({ clientId }) });
        await expectErrorResponse(res, 401, 'auth');
    });
});

describe('GET /api/dashboard/visit-packages', () => {
    const mockAdmin = createMockSupabase();
    const db = recordQueries(mockAdmin);
    const bizId = 'biz-uuid';

    beforeEach(() => {
        jest.clearAllMocks();
        db.queries.length = 0;
        (getBizContextForManagers as jest.Mock).mockResolvedValue({
            supabase: {},
            userId: 'user-uuid',
            bizId,
        });
        (createSupabaseAdminClient as jest.Mock).mockReturnValue(db.client);
    });

    test('должен вернуть список проданных пакетов', async () => {
        const planRows = [
            {
                id: 'plan-1',
                name_ru: 'Пакет 5 визитов',
                name_ky: null,
                name_en: null,
                visit_count: 5,
                branch_ids: null,
            },
        ];
        const packageRows = [
            {
                id: 'pkg-1',
                client_id: 'client-1',
                plan_id: 'plan-1',
                remaining_visits: 3,
                valid_until: '2025-12-31',
                purchased_at: '2024-01-01T00:00:00Z',
                created_at: '2024-01-01T00:00:00Z',
            },
        ];
        const profiles = [{ id: 'client-1', full_name: 'Иван Иванов' }];
        mockAdmin.from
            .mockReturnValueOnce(businessTimeZone())
            .mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                eq: jest.fn().mockResolvedValue({ data: planRows, error: null }),
            })
            .mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                in: jest.fn().mockReturnThis(),
                order: jest.fn().mockResolvedValue({ data: packageRows, error: null }),
            })
            .mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                in: jest.fn().mockResolvedValue({ data: profiles, error: null }),
            });

        const req = createMockRequest('http://localhost/api/dashboard/visit-packages', { method: 'GET' });
        const res = await GET(req);
        const data = await expectSuccessResponse(res, 200);

        expect(data.data).toHaveProperty('packages');
        expect(Array.isArray(data.data.packages)).toBe(true);
        expect(data.data.packages[0]).toHaveProperty('remaining_visits', 3);
        expect(data.data.packages[0]).toHaveProperty('client_name', 'Иван Иванов');
        expectBusinessScoped(db, 'visit_package_plans', bizId);
        expectBusinessScoped(db, 'businesses', bizId, 'id');
    });

    test('должен вернуть пустой список если у бизнеса нет планов', async () => {
        mockAdmin.from.mockReturnValue({
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
        });

        const req = createMockRequest('http://localhost/api/dashboard/visit-packages', { method: 'GET' });
        const res = await GET(req);
        const data = await expectSuccessResponse(res, 200);

        expect(data.data).toHaveProperty('packages');
        expect(data.data.packages).toEqual([]);
    });

    test('должен принять query status=active и отфильтровать', async () => {
        const planRows = [{ id: 'plan-1', name_ru: 'П', name_ky: null, name_en: null, visit_count: 5, branch_ids: null }];
        mockAdmin.from
            .mockReturnValueOnce(businessTimeZone())
            .mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                eq: jest.fn().mockResolvedValue({ data: planRows, error: null }),
            })
            .mockReturnValueOnce({
                select: jest.fn().mockReturnThis(),
                in: jest.fn().mockReturnThis(),
                order: jest.fn().mockReturnThis(),
                is: jest.fn().mockReturnThis(),
                gte: jest.fn().mockReturnThis(),
                gt: jest.fn().mockResolvedValue({ data: [], error: null }),
            });

        const req = createMockRequest('http://localhost/api/dashboard/visit-packages?status=active', { method: 'GET' });
        const res = await GET(req);
        const data = await expectSuccessResponse(res, 200);
        expect(data.data).toHaveProperty('packages');
    });

    test('должен вернуть 403 при отсутствии доступа к бизнесу', async () => {
        const { BizAccessError } = await import('@/lib/authDiagnostics');
        (getBizContextForManagers as jest.Mock).mockRejectedValue(new BizAccessError('NO_BIZ_ACCESS'));

        const req = createMockRequest('http://localhost/api/dashboard/visit-packages', { method: 'GET' });
        const res = await GET(req);
        await expectErrorResponse(res, 403, 'forbidden');
    });
});
