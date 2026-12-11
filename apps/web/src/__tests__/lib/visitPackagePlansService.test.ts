import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import {
  createVisitPackagePlan,
  isPlanTidyOnlyPatch,
  listVisitPackagePlans,
  updateVisitPackagePlan,
  type VisitPackagePlansAdminLike,
} from '@/lib/visitPackagePlansService';

describe('visitPackagePlansService', () => {
  const bizId = 'biz-uuid';
  const planId = 'plan-uuid';

  function createAdmin() {
    return {
      from: jest.fn(),
    } as unknown as jest.Mocked<VisitPackagePlansAdminLike>;
  }

  test('lists mapped visit package plans', async () => {
    const admin = createAdmin();
    admin.from.mockReturnValueOnce({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      order: jest.fn().mockResolvedValue({
        data: [
          {
            id: planId,
            biz_id: bizId,
            name_ru: 'Пакет 5 визитов',
            name_ky: null,
            name_en: null,
            visit_count: 5,
            validity_days: 90,
            discount_type: 'percent',
            discount_value: '20',
            service_id: null,
            branch_ids: null,
            is_active: true,
            created_at: '2024-01-01T00:00:00Z',
            updated_at: '2024-01-01T00:00:00Z',
          },
        ],
        error: null,
      }),
    });

    const result = await listVisitPackagePlans({ admin, bizId });

    expect(result).toEqual({
      ok: true,
      data: {
        plans: [
          {
            id: planId,
            biz_id: bizId,
            name_ru: 'Пакет 5 визитов',
            name_ky: null,
            name_en: null,
            visit_count: 5,
            validity_days: 90,
            discount_type: 'percent',
            discount_value: 20,
            service_id: null,
            branch_ids: null,
            price: null,
            is_active: true,
            created_at: '2024-01-01T00:00:00Z',
            updated_at: '2024-01-01T00:00:00Z',
          },
        ],
      },
    });
  });

  test('creates visit package plan', async () => {
    const admin = createAdmin();
    admin.from.mockReturnValueOnce({
      insert: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({
        data: {
          id: planId,
          name_ru: 'Пакет 10 визитов',
          visit_count: 10,
          validity_days: 180,
          discount_type: 'fixed_price',
          discount_value: '5000',
          is_active: true,
          created_at: '2024-01-01T00:00:00Z',
        },
        error: null,
      }),
    });

    const result = await createVisitPackagePlan({
      admin,
      bizId,
      body: {
        name_ru: 'Пакет 10 визитов',
        visit_count: 10,
        validity_days: 180,
        discount_type: 'fixed_price',
        discount_value: 5000,
      },
    });

    expect(result).toEqual({
      ok: true,
      data: {
        plan: {
          id: planId,
          name_ru: 'Пакет 10 визитов',
          visit_count: 10,
          validity_days: 180,
          discount_type: 'fixed_price',
          discount_value: 5000,
          price: null,
          is_active: true,
          created_at: '2024-01-01T00:00:00Z',
        },
      },
    });
  });

  test('returns updated false for empty patch body', async () => {
    const admin = createAdmin();
    admin.from.mockReturnValueOnce({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({
        data: { id: planId, biz_id: bizId },
        error: null,
      }),
    });

    const result = await updateVisitPackagePlan({
      admin,
      planId,
      bizId,
      body: {},
    });

    expect(result).toEqual({
      ok: true,
      data: {
        plan_id: planId,
        updated: false,
      },
    });
  });

  test('returns not_found when patch target belongs to another business', async () => {
    const admin = createAdmin();
    const eq = jest.fn().mockReturnThis();
    admin.from.mockReturnValueOnce({
      select: jest.fn().mockReturnThis(),
      eq,
      // The read is limited to the business, so a plan of another business is not found.
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
    });

    const result = await updateVisitPackagePlan({
      admin,
      planId,
      bizId,
      body: { name_ru: 'Новое имя' },
    });

    expect(result).toEqual({
      ok: false,
      error: 'not_found',
      message: 'План пакета не найден или доступ запрещён',
      status: 404,
    });
    expect(eq).toHaveBeenCalledWith('biz_id', bizId);
  });

  /** from(table) answers from a queue per table; update and insert record what was written. */
  function planAdmin(results: Record<string, Array<{ data: unknown; error: unknown }>>) {
    const writes: unknown[] = [];
    const from = jest.fn((table: string) => {
      const queue = results[table];
      if (!queue?.length) throw new Error('unexpected table ' + table);
      const result = queue.length > 1 ? queue.shift()! : queue[0];
      const chain: Record<string, unknown> = {};
      for (const name of ['select', 'eq', 'in']) chain[name] = jest.fn(() => chain);
      chain.update = jest.fn((row: unknown) => { writes.push(row); return chain; });
      chain.insert = jest.fn((row: unknown) => { writes.push(row); return chain; });
      chain.maybeSingle = jest.fn(async () => result);
      chain.single = jest.fn(async () => result);
      chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
      return chain;
    });
    return { admin: { from } as unknown as jest.Mocked<VisitPackagePlansAdminLike>, writes };
  }
  const prepaidPlan = { id: planId, biz_id: bizId, discount_type: 'percent', discount_value: '0', price: '1500', service_id: null, branch_ids: null };

  test('PATCH checks the plan as it will be: removing the price of a prepaid plan needs a card discount', async () => {
    const { admin, writes } = planAdmin({ visit_package_plans: [{ data: prepaidPlan, error: null }] });
    const result = await updateVisitPackagePlan({ admin, planId, bizId, body: { price: null } });
    expect(result).toEqual({ ok: false, error: 'validation', status: 400,
      message: serverBookingRu['server.booking.planDiscountRequired'], details: { code: 'PLAN_DISCOUNT_REQUIRED' } });
    expect(writes).toEqual([]);
  });

  test('PATCH: a zero visit price is PLAN_DISCOUNT_INVALID; a valid card is written', async () => {
    const card = { ...prepaidPlan, price: null, discount_type: 'percent', discount_value: '10' };
    const bad = planAdmin({ visit_package_plans: [{ data: card, error: null }] });
    expect(await updateVisitPackagePlan({ admin: bad.admin, planId, bizId, body: { discount_type: 'fixed_price', discount_value: 0 } }))
      .toMatchObject({ status: 400, details: { code: 'PLAN_DISCOUNT_INVALID' } });
    const ok = planAdmin({ visit_package_plans: [{ data: card, error: null },
      { data: { id: planId, name_ru: 'Карта', is_active: true, updated_at: '2026-12-10T00:00:00Z' }, error: null }] });
    expect(await updateVisitPackagePlan({ admin: ok.admin, planId, bizId, body: { discount_value: 15 } })).toMatchObject({ ok: true });
    expect(ok.writes).toEqual([expect.objectContaining({ discount_value: 15 })]);
  });

  test('S8: a legacy card without a discount can be renamed and switched off; changing its discount is still checked', async () => {
    const legacy = { ...prepaidPlan, price: null, discount_type: 'percent', discount_value: '0' };
    const renamed = { id: planId, name_ru: 'Новое', is_active: false, updated_at: '2026-12-10T00:00:00Z' };
    const ok = planAdmin({ visit_package_plans: [{ data: legacy, error: null }, { data: renamed, error: null }] });
    expect(await updateVisitPackagePlan({ admin: ok.admin, planId, bizId, body: { name_ru: 'Новое', is_active: false } })).toMatchObject({ ok: true });
    expect(ok.writes).toEqual([expect.objectContaining({ name_ru: 'Новое', is_active: false })]);
    const bad = planAdmin({ visit_package_plans: [{ data: legacy, error: null }] });
    expect(await updateVisitPackagePlan({ admin: bad.admin, planId, bizId, body: { discount_value: 0.5 } }))
      .toMatchObject({ status: 400, details: { code: 'PLAN_DISCOUNT_INVALID' } });
    expect(bad.writes).toEqual([]);
  });

  test('PATCH: a service or branch of another business is refused (PLAN_SERVICE_INVALID / PLAN_BRANCH_INVALID)', async () => {
    const service = planAdmin({ visit_package_plans: [{ data: prepaidPlan, error: null }], services: [{ data: null, error: null }] });
    expect(await updateVisitPackagePlan({ admin: service.admin, planId, bizId, body: { service_id: '550e8400-e29b-41d4-a716-446655440001' } }))
      .toMatchObject({ status: 400, details: { code: 'PLAN_SERVICE_INVALID' } });
    const branch = planAdmin({ visit_package_plans: [{ data: prepaidPlan, error: null }], branches: [{ data: [{ id: 'b-1' }], error: null }] });
    expect(await updateVisitPackagePlan({ admin: branch.admin, planId, bizId, body: { branch_ids: ['b-1', 'b-other'] } }))
      .toMatchObject({ status: 400, details: { code: 'PLAN_BRANCH_INVALID' } });
    expect([...service.writes, ...branch.writes]).toEqual([]);
  });

  test('create: a card without a discount is refused; a prepaid plan is stored as percent 0; a CHECK refusal is the user input', async () => {
    const none = planAdmin({});
    expect(await createVisitPackagePlan({ admin: none.admin, bizId, body: { name_ru: 'Карта', visit_count: 5, validity_days: 30 } }))
      .toMatchObject({ status: 400, details: { code: 'PLAN_DISCOUNT_REQUIRED' } });
    const made = planAdmin({ visit_package_plans: [{ data: { id: planId }, error: null }] });
    await createVisitPackagePlan({ admin: made.admin, bizId, body: { name_ru: 'Пять', visit_count: 5, validity_days: 30, price: 1500 } });
    expect(made.writes).toEqual([expect.objectContaining({ discount_type: 'percent', discount_value: 0, price: 1500, is_active: true, biz_id: bizId })]);
    const check = planAdmin({ visit_package_plans: [{ data: null, error: { code: '23514', message: 'visit_package_plans_card_discount_check' } }] });
    const refused = await createVisitPackagePlan({ admin: check.admin, bizId, body: { name_ru: 'К', visit_count: 5, validity_days: 30, discount_type: 'percent', discount_value: 10 } });
    expect(refused).toMatchObject({ status: 400, details: { code: 'PLAN_DISCOUNT_INVALID' } });
    expect(JSON.stringify(refused)).not.toContain('card_discount_check');
  });

  test('tidy-only patches (rename, switch off) need no tariff; anything else does', () => {
    expect(isPlanTidyOnlyPatch({ name_ru: 'Новое' })).toBe(true);
    expect(isPlanTidyOnlyPatch({ is_active: false, name_en: 'New' })).toBe(true);
    expect(isPlanTidyOnlyPatch({ is_active: true })).toBe(false);
    expect(isPlanTidyOnlyPatch({ price: 100 })).toBe(false);
  });
});
