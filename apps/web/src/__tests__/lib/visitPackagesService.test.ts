jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn() }));

import {
  listVisitPackages,
  sellVisitPackage,
  type VisitPackagesAdminLike,
} from '@/lib/visitPackagesService';

describe('visitPackagesService', () => {
  const bizId = 'biz-uuid';
  const clientId = 'client-uuid';
  const planId = 'plan-uuid';

  function createAdmin() {
    return {
      from: jest.fn(),
    } as unknown as jest.Mocked<VisitPackagesAdminLike>;
  }

  /** A sale admin: from(table) answers from a queue per table (branches and profiles have defaults). */
  function saleAdmin(tables: Record<string, unknown[]>) {
    const queues: Record<string, unknown[]> = {
      branches: [branchList([{ id: 'branch-only' }])],
      profiles: [profileName('Иван Иванов')],
      ...tables,
    };
    const from = jest.fn((table: string) => {
      const queue = queues[table];
      if (!queue || queue.length === 0) throw new Error('unexpected table ' + table);
      return queue.length > 1 ? queue.shift() : queue[0];
    });
    return { from } as unknown as jest.Mocked<VisitPackagesAdminLike>;
  }

  test('returns empty list when business has no plans', async () => {
    const admin = createAdmin();
    admin.from.mockReturnValueOnce({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockResolvedValue({
        data: [],
        error: null,
      }),
    });

    const result = await listVisitPackages({
      admin,
      bizId,
      query: {},
      today: '2026-03-27',
    });

    expect(result).toEqual({
      ok: true,
      data: {
        packages: [],
      },
    });
  });

  test('filters listed packages by branch id', async () => {
    const admin = createAdmin();
    admin.from
      .mockReturnValueOnce({
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockResolvedValue({
          data: [
            {
              id: planId,
              name_ru: 'Пакет',
              name_ky: null,
              name_en: null,
              visit_count: 5,
              branch_ids: ['branch-1'],
            },
          ],
          error: null,
        }),
      })
      .mockReturnValueOnce({
        select: jest.fn().mockReturnThis(),
        in: jest.fn().mockReturnThis(),
        order: jest.fn().mockResolvedValue({
          data: [
            {
              id: 'pkg-1',
              client_id: clientId,
              plan_id: planId,
              remaining_visits: 2,
              valid_until: '2026-04-01',
              purchased_at: '2026-03-01T00:00:00Z',
              created_at: '2026-03-01T00:00:00Z',
            },
          ],
          error: null,
        }),
      })
      .mockReturnValueOnce({
        select: jest.fn().mockReturnThis(),
        in: jest.fn().mockResolvedValue({
          data: [{ id: clientId, full_name: 'Иван Иванов' }],
          error: null,
        }),
      });

    const result = await listVisitPackages({
      admin,
      bizId,
      query: { branchId: 'branch-1' },
      today: '2026-03-27',
    });

    expect(result).toEqual({
      ok: true,
      data: {
        packages: [
          {
            id: 'pkg-1',
            client_id: clientId,
            client_name: 'Иван Иванов',
            plan_id: planId,
            remaining_visits: 2,
            valid_until: '2026-04-01',
            purchased_at: '2026-03-01T00:00:00Z',
            created_at: '2026-03-01T00:00:00Z',
            plan_name_ru: 'Пакет',
            plan_name_ky: null,
            plan_name_en: null,
            plan_visit_count: 5,
            sale_price: null,
            payment_method: null,
            visits_total: null,
          },
        ],
      },
    });
  });

  test('rejects inactive plan on sale', async () => {
    const admin = saleAdmin({
      visit_package_plans: [planLookup({ ...activePlan, validity_days: 90, is_active: false })],
    });

    const result = await sellVisitPackage({
      admin,
      bizId,
      clientId,
      body: { plan_id: planId },
      now: new Date('2026-03-27T10:00:00.000Z'),
    });

    expect(result).toEqual({
      ok: false,
      error: 'validation',
      message: 'План пакета деактивирован',
      status: 400,
    });
  });

  test('sells package with computed validity date', async () => {
    const sold = { ...soldRow, purchased_at: '2026-03-27T10:00:00.000Z', created_at: '2026-03-27T10:00:00.000Z' };
    const admin = saleAdmin({
      visit_package_plans: [planLookup()],
      businesses: [businessTimeZone()],
      client_visit_packages: [insertReturning(sold)],
    });

    const result = await sellVisitPackage({
      admin,
      bizId,
      clientId,
      body: { plan_id: planId },
      now: new Date('2026-03-27T10:00:00.000Z'),
    });

    expect(result).toEqual({
      ok: true,
      data: {
        package: {
          id: 'pkg-1',
          client_id: clientId,
          plan_id: planId,
          remaining_visits: 5,
          valid_until: '2026-04-26',
          purchased_at: '2026-03-27T10:00:00.000Z',
          created_at: '2026-03-27T10:00:00.000Z',
          sale_price: null,
          payment_method: null,
          branch_id: null,
          visits_total: null,
        },
      },
    });
  });

  // API-11: a retried sale must not sell twice, and terms follow the business calendar.
  const activePlan = { id: planId, biz_id: bizId, visit_count: 5, validity_days: 30, is_active: true, price: null, branch_ids: null };
  const soldRow = {
    id: 'pkg-1',
    client_id: clientId,
    plan_id: planId,
    remaining_visits: 5,
    valid_until: '2026-04-26',
    purchased_at: '2026-03-26T19:30:00.000Z',
    created_at: '2026-03-26T19:30:00.000Z',
  };
  const soldPackage = { ...soldRow, sale_price: null, payment_method: null, branch_id: null, visits_total: null };
  function planLookup(plan: Record<string, unknown> = activePlan) {
    return {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: plan, error: null }),
    };
  }
  function insertReturning(data: unknown, error: unknown = null) {
    const insert = jest.fn().mockReturnThis();
    return { insert, select: jest.fn().mockReturnThis(), single: jest.fn().mockResolvedValue({ data, error }) };
  }
  const byRequestId = (data: unknown) => ({
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data, error: null }),
  });

  test('the term starts on the business date: 01:30 in Bishkek is already the next day', async () => {
    const insert = insertReturning(soldRow);
    const admin = saleAdmin({ visit_package_plans: [planLookup()], businesses: [businessTimeZone()], client_visit_packages: [insert] });

    await sellVisitPackage({ admin, bizId, clientId, body: { plan_id: planId }, requestId: 'req-1', now: new Date('2026-03-26T19:30:00.000Z') });

    // UTC says 2026-03-26 (+30 = 04-25); the business is on 2026-03-27 (+30 = 04-26).
    expect(insert.insert).toHaveBeenCalledWith(expect.objectContaining({ valid_until: '2026-04-26', request_id: 'req-1' }));
  });

  test('a priceless plan stays a discount card: no sale price or method, but the snapshots are kept', async () => {
    const insert = insertReturning(soldRow);
    const admin = saleAdmin({ visit_package_plans: [planLookup()], businesses: [businessTimeZone()], client_visit_packages: [insert] });

    await sellVisitPackage({ admin, bizId, clientId, body: { plan_id: planId, payment_method: 'card' }, actorId: 'manager-1' });

    expect(insert.insert).toHaveBeenCalledWith(expect.objectContaining({
      sale_price: null, payment_method: null, visits_total: 5, branch_id: 'branch-only', client_name: 'Иван Иванов', sold_by: 'manager-1',
    }));
  });

  test('a priced plan is sold as a prepayment at the plan price, cash by default', async () => {
    const insert = insertReturning({ ...soldRow, sale_price: '1500.00', payment_method: 'cash', branch_id: 'branch-1', visits_total: 5 });
    const admin = saleAdmin({
      visit_package_plans: [planLookup({ ...activePlan, price: '1500.00', branch_ids: ['branch-1'] })],
      businesses: [businessTimeZone()],
      client_visit_packages: [insert],
    });

    const result = await sellVisitPackage({ admin, bizId, clientId, body: { plan_id: planId }, actorId: 'manager-1' });

    expect(insert.insert).toHaveBeenCalledWith(expect.objectContaining({ sale_price: 1500, payment_method: 'cash', branch_id: 'branch-1' }));
    expect(result).toMatchObject({ ok: true, data: { package: { sale_price: 1500, payment_method: 'cash', branch_id: 'branch-1', visits_total: 5 } } });
  });

  test('the chosen payment method and branch are recorded; a branch of another business is refused', async () => {
    const insert = insertReturning(soldRow);
    const admin = saleAdmin({
      visit_package_plans: [planLookup({ ...activePlan, price: 900 })],
      businesses: [businessTimeZone()],
      branches: [branchRow({ id: 'branch-2' })],
      client_visit_packages: [insert],
    });
    await sellVisitPackage({ admin, bizId, clientId, body: { plan_id: planId, payment_method: 'transfer', branch_id: 'branch-2' } });
    expect(insert.insert).toHaveBeenCalledWith(expect.objectContaining({ payment_method: 'transfer', branch_id: 'branch-2' }));

    const foreign = saleAdmin({ visit_package_plans: [planLookup({ ...activePlan, price: 900 })], branches: [branchRow(null)] });
    const refused = await sellVisitPackage({ admin: foreign, bizId, clientId, body: { plan_id: planId, branch_id: 'branch-x' } });
    expect(refused).toEqual({ ok: false, error: 'validation', message: 'Филиал продажи не найден в этом бизнесе', status: 400 });
  });

  test('a business with several branches and a plan for all of them records the sale without a branch', async () => {
    const insert = insertReturning(soldRow);
    const admin = saleAdmin({
      visit_package_plans: [planLookup({ ...activePlan, price: 900 })],
      businesses: [businessTimeZone()],
      branches: [branchList([{ id: 'a' }, { id: 'b' }])],
      client_visit_packages: [insert],
    });
    await sellVisitPackage({ admin, bizId, clientId, body: { plan_id: planId } });
    expect(insert.insert).toHaveBeenCalledWith(expect.objectContaining({ branch_id: null }));
  });

  test('the same sale request again returns the package it sold instead of selling another', async () => {
    const admin = saleAdmin({
      visit_package_plans: [planLookup()],
      businesses: [businessTimeZone()],
      client_visit_packages: [insertReturning(null, { code: '23505', message: 'duplicate key value violates unique constraint' }), byRequestId(soldRow)],
    });

    const result = await sellVisitPackage({ admin, bizId, clientId, body: { plan_id: planId }, requestId: 'req-1', now: new Date('2026-03-26T19:30:00.000Z') });

    expect(result).toEqual({ ok: true, data: { replayed: true, package: soldPackage } });
  });

  test('a request key reused for another client or plan is a conflict', async () => {
    const admin = saleAdmin({
      visit_package_plans: [planLookup()],
      businesses: [businessTimeZone()],
      client_visit_packages: [insertReturning(null, { code: '23505', message: 'duplicate' }), byRequestId({ ...soldRow, client_id: 'someone-else' })],
    });

    const result = await sellVisitPackage({ admin, bizId, clientId, body: { plan_id: planId }, requestId: 'req-1' });

    expect(result).toMatchObject({ ok: false, error: 'conflict', status: 409 });
  });

  test('a failed insert is a 500 without database text, and is logged', async () => {
    const { logError } = jest.requireMock('@/lib/log');
    const admin = saleAdmin({
      visit_package_plans: [planLookup()],
      businesses: [businessTimeZone()],
      client_visit_packages: [insertReturning(null, { code: '42P01', message: 'relation secret_table does not exist' })],
    });

    const result = await sellVisitPackage({ admin, bizId, clientId, body: { plan_id: planId } });

    expect(result).toEqual({ ok: false, error: 'server', message: 'Не удалось оформить пакет', status: 500 });
    expect(logError).toHaveBeenCalledWith('VisitPackages', 'Visit package sale failed', expect.objectContaining({ code: '42P01' }));
  });

  test('without a stored time zone the platform default (Asia/Bishkek) is used', async () => {
    const insert = insertReturning(soldRow);
    const admin = saleAdmin({ visit_package_plans: [planLookup()], businesses: [businessTimeZone(null)], client_visit_packages: [insert] });

    await sellVisitPackage({ admin, bizId, clientId, body: { plan_id: planId }, now: new Date('2026-03-26T19:30:00.000Z') });

    expect(insert.insert).toHaveBeenCalledWith(expect.objectContaining({ valid_until: '2026-04-26' }));
    expect(insert.insert.mock.calls[0][0]).not.toHaveProperty('request_id');
  });

  test('a package of a deleted account is listed with the name kept at the sale', async () => {
    const admin = createAdmin();
    admin.from
      .mockReturnValueOnce({
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockResolvedValue({ data: [{ id: planId, name_ru: 'Пакет', name_ky: null, name_en: null, visit_count: 3, branch_ids: null }], error: null }),
      })
      .mockReturnValueOnce({
        select: jest.fn().mockReturnThis(),
        in: jest.fn().mockReturnThis(),
        order: jest.fn().mockResolvedValue({
          data: [{ ...soldRow, client_id: null, client_name: 'Айжан', sale_price: '900.00', payment_method: 'card', visits_total: 3 }],
          error: null,
        }),
      });

    const result = await listVisitPackages({ admin, bizId, query: {}, today: '2026-03-27' });

    expect(result).toMatchObject({ ok: true, data: { packages: [{ client_id: null, client_name: 'Айжан', sale_price: 900, payment_method: 'card', visits_total: 3 }] } });
    expect(admin.from).toHaveBeenCalledTimes(2);
  });
});

function businessTimeZone(tz: string | null = 'Asia/Bishkek') {
  return {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: { tz }, error: null }),
  };
}

function branchList(rows: Array<{ id: string }>) {
  return {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue({ data: rows, error: null }),
  };
}

function branchRow(row: { id: string } | null) {
  return {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: row, error: null }),
  };
}

function profileName(fullName: string | null) {
  return {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: fullName ? { full_name: fullName } : null, error: null }),
  };
}
