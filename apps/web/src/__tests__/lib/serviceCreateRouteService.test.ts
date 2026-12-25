import { createTableMock, expectBusinessScoped, type RecordedQuery } from '../api/testHelpers';

import {
  createServiceRouteEntry,
  type ServiceCreateAdminLike,
} from '@/lib/serviceCreateRouteService';

describe('serviceCreateRouteService', () => {
  function createAdmin() {
    return {
      from: jest.fn(),
    } as unknown as jest.Mocked<ServiceCreateAdminLike>;
  }

  function createBranchesQuery(branchIds: string[]) {
    return {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({
        data: branchIds.map((id) => ({ id })),
        error: null,
      }),
    };
  }

  function createServicesInsertQuery(inserted: Array<{ id: string; branch_id: string }>) {
    return {
      insert: jest.fn().mockReturnThis(),
      select: jest.fn().mockResolvedValue({
        data: inserted,
        error: null,
      }),
    };
  }

  test('rejects empty branch selection', async () => {
    const admin = createAdmin();

    const result = await createServiceRouteEntry({
      admin,
      bizId: 'biz-id',
      body: {
        name_ru: 'Test Service',
        duration_min: 60,
        price_from: 1000,
        price_to: 1500,
      },
    });

    expect(result).toEqual({
      ok: false,
      error: 'validation',
      message: 'Необходимо указать хотя бы один филиал',
      status: 400,
    });
  });

  test('rejects a negative price before writing any service', async () => {
    const admin = createAdmin();

    const result = await createServiceRouteEntry({
      admin,
      bizId: 'biz-id',
      body: {
        name_ru: 'Test Service',
        duration_min: 60,
        price_from: 0,
        price_to: -300,
        branch_ids: ['branch-id-1'],
      },
    });

    expect(result).toEqual({
      ok: false,
      error: 'validation',
      message: 'Цена не может быть отрицательной',
      status: 400,
    });
    expect(admin.from).not.toHaveBeenCalled();
  });

  test('rejects branches outside business ownership', async () => {
    const admin = createAdmin();
    admin.from.mockReturnValueOnce(createBranchesQuery(['branch-id-1']));

    const result = await createServiceRouteEntry({
      admin,
      bizId: 'biz-id',
      body: {
        name_ru: 'Test Service',
        duration_min: 60,
        price_from: 1000,
        price_to: 1500,
        branch_ids: ['branch-id-1', 'branch-id-2'],
      },
    });

    expect(result).toEqual({
      ok: false,
      error: 'validation',
      message: 'Некоторые филиалы не принадлежат этому бизнесу',
      details: { missing: ['branch-id-2'] },
      status: 400,
    });
  });

  test('creates services for all resolved branch ids', async () => {
    const admin = createAdmin();
    admin.from
      .mockReturnValueOnce(createBranchesQuery(['branch-id-1', 'branch-id-2']))
      .mockReturnValueOnce(
        createServicesInsertQuery([
          { id: 'service-id-1', branch_id: 'branch-id-1' },
          { id: 'service-id-2', branch_id: 'branch-id-2' },
        ]),
      );

    const result = await createServiceRouteEntry({
      admin,
      bizId: 'biz-id',
      body: {
        name_ru: ' Test Service ',
        name_en: 'Test Service EN',
        name_ky: 'Test Service KY',
        duration_min: 60,
        price_from: 1000,
        price_to: 1500,
        branch_ids: ['branch-id-1', 'branch-id-2', 'branch-id-1'],
      },
    });

    expect(result).toEqual({
      ok: true,
      data: {
        count: 2,
        ids: ['service-id-1', 'service-id-2'],
        masters_linked: 0,
      },
    });
  });

  describe('the masters chosen in the form', () => {
    const [aigul, bekzat, elsewhere] = ['1', '2', '3'].map((digit) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`);
    const has = (query: RecordedQuery, method: string) => query.calls.some(([name]) => name === method);

    function adminWith(overrides: Record<string, unknown> = {}) {
      return createTableMock({
        branches: { data: [{ id: 'branch-1' }, { id: 'branch-2' }] },
        services: (query: RecordedQuery) => (has(query, 'insert') ? { data: [{ id: 'service-1', branch_id: 'branch-1' }, { id: 'service-2', branch_id: 'branch-2' }] } : { data: [] }),
        // The third id is of another business: the read of this one does not return it.
        staff: { data: [{ id: aigul, branch_id: 'branch-1' }, { id: bekzat, branch_id: 'branch-2' }] },
        service_staff: { data: null },
        ...overrides,
      } as never);
    }
    const create = (admin: ReturnType<typeof adminWith>, staff_ids: unknown) => createServiceRouteEntry({
      admin: admin as never, bizId: 'biz-1',
      body: { name_ru: 'Стрижка', duration_min: 45, price_from: 500, price_to: 500, branch_ids: ['branch-1', 'branch-2'], staff_ids: staff_ids as string[] },
    });

    test('each gets the copy of the branch they work in', async () => {
      const admin = adminWith();
      expect(await create(admin, [aigul, bekzat, elsewhere])).toMatchObject({ ok: true, data: { count: 2, masters_linked: 2 } });
      expect(admin.queries.find((query) => query.table === 'service_staff')?.calls[0]).toEqual(['upsert', [
        { service_id: 'service-1', staff_id: aigul, is_active: true }, { service_id: 'service-2', staff_id: bekzat, is_active: true },
      ], { onConflict: 'service_id,staff_id' }]);
      expectBusinessScoped(admin, 'staff', 'biz-1');
      expect(admin.queries.find((query) => query.table === 'staff')?.calls).toContainEqual(['eq', 'is_active', true]);
    });

    test('not saved: the service stays, and the answer says so', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      expect(await create(adminWith({ service_staff: { error: { message: 'timeout' } } }), [aigul])).toMatchObject({ ok: true, data: { count: 2, masters_linked: null } });
      expect(await create(adminWith({ staff: { error: { message: 'timeout' } } }), [aigul])).toMatchObject({ ok: true, data: { masters_linked: null } });
      jest.restoreAllMocks();
    });

    test('something else than ids is refused before the service is saved', async () => {
      for (const wrong of ['all', ['aigul'], [1]]) {
        const admin = adminWith();
        expect(await create(admin, wrong)).toMatchObject({ ok: false, error: 'validation', status: 400 });
        expect(admin.queries.some((query) => has(query, 'insert'))).toBe(false);
      }
    });
  });
});
