import { planFeatureDenial, planLimitsPayload, readPlanAccess, readWhatsAppAllowance, type PlanAccess } from '@/lib/billing/planAccess';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const access = (overrides: Partial<PlanAccess> = {}): PlanAccess => ({
    launched: true,
    plan_code: 'start',
    status: 'free',
    features: [],
    limits: { active_staff: 2, branches: 1, whatsapp_monthly: 0 },
    ...overrides,
});

const rpcReturning = (result: { data: unknown; error: unknown }) => ({ rpc: jest.fn().mockResolvedValue(result) });

describe('planFeatureDenial', () => {
    test('a plan without the feature answers 403 plan_feature_required with the plan that has it', async () => {
        const admin = rpcReturning({ data: access(), error: null });
        const response = await planFeatureDenial(admin as never, 'biz-1', 'promotions');
        expect(admin.rpc).toHaveBeenCalledWith('business_plan_access', { p_biz: 'biz-1' });
        expect(response?.status).toBe(403);
        const body = await response!.json();
        expect(body).toMatchObject({
            ok: false,
            error: 'plan_feature_required',
            message: 'Создание акций доступно на тарифе «Студия» и выше.',
            details: { feature: 'promotions', required_plan: 'studio', plan: 'start' },
        });
    });

    test('visit packages need Salon', async () => {
        const admin = rpcReturning({ data: access({ plan_code: 'studio', features: ['finance', 'promotions', 'analytics_full'] }), error: null });
        const body = await (await planFeatureDenial(admin as never, 'biz-1', 'visit_packages'))!.json();
        expect(body.details).toMatchObject({ required_plan: 'salon', plan: 'studio' });
    });

    test('a plan with the feature passes', async () => {
        const admin = rpcReturning({ data: access({ features: ['finance', 'promotions'] }), error: null });
        expect(await planFeatureDenial(admin as never, 'biz-1', 'finance')).toBeNull();
    });

    test('before launch nothing is enforced', async () => {
        const admin = rpcReturning({ data: access({ launched: false, features: [] }), error: null });
        expect(await planFeatureDenial(admin as never, 'biz-1', 'promotions')).toBeNull();
    });

    test('an unreadable plan does not block the command', async () => {
        expect(await planFeatureDenial(rpcReturning({ data: null, error: { code: '500' } }) as never, 'biz-1', 'promotions')).toBeNull();
        expect(await planFeatureDenial({ rpc: jest.fn().mockRejectedValue(new Error('network')) } as never, 'biz-1', 'promotions')).toBeNull();
    });
});

describe('readWhatsAppAllowance', () => {
    test('returns the number left, null for no limit or a failed read', async () => {
        expect(await readWhatsAppAllowance(rpcReturning({ data: 12, error: null }) as never, 'b')).toBe(12);
        expect(await readWhatsAppAllowance(rpcReturning({ data: null, error: null }) as never, 'b')).toBeNull();
        expect(await readWhatsAppAllowance(rpcReturning({ data: null, error: { code: 'x' } }) as never, 'b')).toBeNull();
        expect(await readWhatsAppAllowance({ rpc: jest.fn().mockRejectedValue(new Error('x')) } as never, 'b')).toBeNull();
    });
});

describe('planLimitsPayload', () => {
    test('flattens the limits for the staff and branch payloads', async () => {
        const read = await readPlanAccess(rpcReturning({ data: access(), error: null }) as never, 'b');
        expect(planLimitsPayload(read)).toEqual({
            launched: true, plan_code: 'start', status: 'free', active_staff: 2, branches: 1, whatsapp_monthly: 0,
        });
        expect(planLimitsPayload(null)).toBeNull();
    });
});
