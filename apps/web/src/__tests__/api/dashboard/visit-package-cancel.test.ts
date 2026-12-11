/**
 * POST /api/dashboard/visit-packages/[id]/cancel: cancelling a package sale with a refund (D2).
 * The refund is computed by SQL cancel_visit_package_sale (scripts/test-visit-packages-db.mjs covers the money);
 * here: the tariff gate, validation, the mapping of refusals and the answer shape.
 */

import { POST } from '@/app/api/dashboard/visit-packages/[id]/cancel/route';
import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { createMockRequest, createMockSupabase, expectErrorResponse, expectSuccessResponse } from '../testHelpers';

import { getBizContextForManagers } from '@/lib/authBiz';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import { getRouteParamUuid } from '@/lib/routeParams';

jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAdminClient: jest.fn() }));
jest.mock('@/lib/routeParams', () => ({ getRouteParamUuid: jest.fn() }));

const packageId = '550e8400-e29b-41d4-a716-446655440010';
const requestId = '550e8400-e29b-41d4-a716-446655440011';
const bizId = 'biz-uuid';
const url = `http://localhost/api/dashboard/visit-packages/${packageId}/cancel`;

describe('POST /api/dashboard/visit-packages/[id]/cancel', () => {
    const admin = createMockSupabase();

    /** rpc: plan access (`access`) and the cancel command (`cancel`). */
    function rpc(cancel: { data: unknown; error: unknown }, access: unknown = null) {
        (admin.rpc as jest.Mock).mockImplementation(async (fn: string) =>
            fn === 'business_plan_access' ? { data: access, error: null } : fn === 'cancel_visit_package_sale' ? cancel : { data: null, error: null });
    }
    const post = (body: unknown) => POST(createMockRequest(url, { method: 'POST', body }), { params: Promise.resolve({ id: packageId }) });

    beforeEach(() => {
        jest.clearAllMocks();
        (getBizContextForManagers as jest.Mock).mockResolvedValue({ supabase: {}, userId: 'manager-uuid', bizId });
        (createSupabaseAdminClient as jest.Mock).mockReturnValue(admin);
        (getRouteParamUuid as jest.Mock).mockResolvedValue(packageId);
    });

    test('cancels the sale and answers the refund the database computed', async () => {
        rpc({ data: { packageId, refundAmount: '666.67', refundMethod: 'cash', cancelledAt: '2026-12-10T05:00:00Z', branchId: 'branch-1', alreadyCancelled: false }, error: null });
        const data = await expectSuccessResponse(await post({ reason: 'Клиент передумал', request_id: requestId, expected_refund: 666.67 }), 200);
        expect(data.data).toEqual({ package_id: packageId, status: 'cancelled', refund_amount: 666.67, refund_method: 'cash',
            cancelled_at: '2026-12-10T05:00:00Z', branch_id: 'branch-1', already_cancelled: false });
        expect(admin.rpc).toHaveBeenCalledWith('cancel_visit_package_sale', {
            p_biz_id: bizId, p_actor_id: 'manager-uuid', p_package_id: packageId, p_reason: 'Клиент передумал',
            p_request_id: requestId, p_expected_refund: 666.67,
        });
    });

    test('a refund that moved since the dialog opened is 409 with the new amount', async () => {
        rpc({ data: null, error: { code: 'PT409', message: 'PACKAGE_REFUND_CHANGED', details: '333.34' } });
        const json = await expectErrorResponse(await post({ reason: 'Ошибка продажи', request_id: requestId, expected_refund: 666.67 }), 409, 'conflict');
        expect(json.details).toEqual({ code: 'PACKAGE_REFUND_CHANGED', refund: 333.34 });
    });

    test('an unknown package or one of another business is 404 without database text', async () => {
        rpc({ data: null, error: { code: 'P0002', message: 'PACKAGE_NOT_FOUND' } });
        const json = await expectErrorResponse(await post({ reason: 'Ошибка', request_id: requestId }), 404, 'not_found');
        expect(json.message).toBe(serverBookingRu['server.booking.packageNotFound']);
    });

    test.each([
        [{ request_id: requestId }],
        [{ reason: 'ab', request_id: requestId }],
        [{ reason: 'Ошибка', request_id: 'not-a-uuid' }],
        [{ reason: 'Ошибка', request_id: requestId, extra: 1 }],
    ])('an invalid body %j is 400 and nothing is cancelled', async (body) => {
        rpc({ data: null, error: { message: 'must not be called' } });
        await expectErrorResponse(await post(body), 400, 'validation');
        expect(admin.rpc).not.toHaveBeenCalledWith('cancel_visit_package_sale', expect.anything());
    });

    test('N3: without the packages feature the sale can still be cancelled (a refund is not a paid feature)', async () => {
        rpc({ data: { packageId, refundAmount: '0', refundMethod: 'cash', cancelledAt: '2026-12-10T05:00:00Z', branchId: null, alreadyCancelled: false }, error: null },
            { launched: true, plan_code: 'start', status: 'active', features: [], limits: { active_staff: 1, branches: 1, whatsapp_monthly: 0 } });
        await expectSuccessResponse(await post({ reason: 'Ошибка', request_id: requestId }), 200);
        expect(admin.rpc).toHaveBeenCalledWith('cancel_visit_package_sale', expect.anything());
        expect(admin.rpc).not.toHaveBeenCalledWith('business_plan_access', expect.anything());
    });

    test('S5: a visit of the package pending in an open shift is 409 PACKAGE_VISIT_PENDING with the readable text', async () => {
        rpc({ data: null, error: { code: 'PT409', message: 'PACKAGE_VISIT_PENDING' } });
        const json = await expectErrorResponse(await post({ reason: 'Ошибка', request_id: requestId }), 409, 'conflict');
        expect(json.details).toEqual({ code: 'PACKAGE_VISIT_PENDING' });
        expect(json.message).toBe(serverBookingRu['server.booking.packageVisitPending']);
    });

    test('S4: a lock timeout is 409 PACKAGE_BUSY (retry), not 500', async () => {
        rpc({ data: null, error: { code: '55P03', message: 'canceling statement due to lock timeout' } });
        const json = await expectErrorResponse(await post({ reason: 'Ошибка', request_id: requestId }), 409, 'conflict');
        expect(json.details).toEqual({ code: 'PACKAGE_BUSY' });
        expect(json.message).toBe(serverBookingRu['server.booking.packageBusy']);
        expect(JSON.stringify(json)).not.toContain('lock timeout');
    });

    test('a staff member without manager rights is refused', async () => {
        const { BizAccessError } = await import('@/lib/authDiagnostics');
        (getBizContextForManagers as jest.Mock).mockRejectedValue(new BizAccessError('NO_BIZ_ACCESS'));
        await expectErrorResponse(await post({ reason: 'Ошибка', request_id: requestId }), 403, 'forbidden');
    });
});
