import { runVisitPackagePlanPatchHttp } from '@/lib/visitPackagePlanPatchHttpService';

jest.mock('@/lib/routeParams', () => ({
  getRouteParamUuid: jest.fn(),
}));

jest.mock('@/lib/withManagerContext', () => ({
  withManagerContext: jest.fn(),
}));

jest.mock('@/lib/visitPackagePlansService', () => ({
  updateVisitPackagePlan: jest.fn(),
  isPlanTidyOnlyPatch: jest.requireActual('@/lib/visitPackagePlansService').isPlanTidyOnlyPatch,
}));

jest.mock('@/lib/billing/planAccess', () => ({
  planFeatureDenial: jest.fn(),
}));

jest.mock('@/lib/validation/apiValidation', () => ({
  validateRequest: jest.fn(),
}));

import { getRouteParamUuid } from '@/lib/routeParams';
import { withManagerContext } from '@/lib/withManagerContext';
import { updateVisitPackagePlan } from '@/lib/visitPackagePlansService';
import { validateRequest } from '@/lib/validation/apiValidation';
import { planFeatureDenial } from '@/lib/billing/planAccess';

describe('visitPackagePlanPatchHttpService', () => {
  const req = new Request('http://localhost/api/dashboard/visit-package-plans/plan-1', {
    method: 'PATCH',
  });
  const context = { params: Promise.resolve({ id: 'plan-1' }) };
  const admin = { from: jest.fn() };
  const bizId = 'biz-uuid';

  beforeEach(() => {
    jest.clearAllMocks();
    (getRouteParamUuid as jest.Mock).mockResolvedValue('plan-1');
    (withManagerContext as jest.Mock).mockImplementation(async (_req, _action, callback) =>
      callback({ admin, bizId }),
    );
  });

  test('loads route param and updates plan', async () => {
    (validateRequest as jest.Mock).mockResolvedValue({
      success: true,
      data: { is_active: false },
    });
    (updateVisitPackagePlan as jest.Mock).mockResolvedValue({
      ok: true,
      data: { plan: { id: 'plan-1', is_active: false } },
    });

    const response = await runVisitPackagePlanPatchHttp(req, context);
    const body = await response.json();

    expect(getRouteParamUuid).toHaveBeenCalledWith(context, 'id');
    expect(updateVisitPackagePlan).toHaveBeenCalledWith({
      admin,
      planId: 'plan-1',
      bizId,
      body: { is_active: false },
    });
    expect(response.status).toBe(200);
    expect(body.data).toEqual({ plan: { id: 'plan-1', is_active: false } });
  });

  test('changing the terms needs the tariff; switching off does not ask', async () => {
    const denied = new Response(JSON.stringify({ error: 'plan_feature_required' }), { status: 403 });
    (planFeatureDenial as jest.Mock).mockResolvedValue(denied);
    (validateRequest as jest.Mock).mockResolvedValue({ success: true, data: { price: 2000 } });
    expect(await runVisitPackagePlanPatchHttp(req, context)).toBe(denied);
    expect(planFeatureDenial).toHaveBeenCalledWith(admin, bizId, 'visit_packages');
    expect(updateVisitPackagePlan).not.toHaveBeenCalled();

    (planFeatureDenial as jest.Mock).mockClear();
    (validateRequest as jest.Mock).mockResolvedValue({ success: true, data: { is_active: false } });
    (updateVisitPackagePlan as jest.Mock).mockResolvedValue({ ok: true, data: { plan: { id: 'plan-1' } } });
    expect((await runVisitPackagePlanPatchHttp(req, context)).status).toBe(200);
    expect(planFeatureDenial).not.toHaveBeenCalled();
  });

  test('a validation refusal of the service keeps its details.code', async () => {
    (planFeatureDenial as jest.Mock).mockResolvedValue(null);
    (validateRequest as jest.Mock).mockResolvedValue({ success: true, data: { discount_value: 0 } });
    (updateVisitPackagePlan as jest.Mock).mockResolvedValue({ ok: false, error: 'validation', status: 400, message: 'x', details: { code: 'PLAN_DISCOUNT_INVALID' } });
    const response = await runVisitPackagePlanPatchHttp(req, context);
    expect(response.status).toBe(400);
    expect((await response.json()).details).toEqual({ code: 'PLAN_DISCOUNT_INVALID' });
  });

  test('returns validation response for invalid PATCH body', async () => {
    const validationResponse = new Response(JSON.stringify({ error: 'bad' }), { status: 400 });
    (validateRequest as jest.Mock).mockResolvedValue({
      success: false,
      response: validationResponse,
    });

    const response = await runVisitPackagePlanPatchHttp(req, context);

    expect(response).toBe(validationResponse);
    expect(updateVisitPackagePlan).not.toHaveBeenCalled();
  });
});
