jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn() }));

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import type { DbQueryClient, DbTableClient } from '@/lib/supabaseTypes';
import {
  cancelVisitPackage,
  listVisitPackages,
  mapVisitPackageRpcError,
  refundPreview,
  sellVisitPackage,
  soldPackageKind,
  soldPackageStatus,
} from '@/lib/visitPackagesService';

type Result = { data: unknown; error: unknown };

/** A chainable query: every filter returns itself and records the call; awaiting it resolves the table's result. */
function query(result: Result) {
  const calls: Array<[string, unknown[]]> = [];
  const builder: Record<string, unknown> = {};
  for (const name of ['select', 'eq', 'in', 'is', 'not', 'gt', 'gte', 'lt', 'or', 'order', 'limit']) {
    builder[name] = jest.fn((...args: unknown[]) => {
      calls.push([name, args]);
      return builder;
    });
  }
  builder.maybeSingle = jest.fn(async () => result);
  builder.then = (resolve: (value: Result) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
  return { builder, calls };
}

function tables(results: Record<string, Result[]>) {
  const made: Record<string, Array<ReturnType<typeof query>>> = {};
  const from = jest.fn((table: string) => {
    const queue = results[table];
    if (!queue?.length) throw new Error(`unexpected table ${table}`);
    const q = query(queue.length > 1 ? queue.shift()! : queue[0]);
    (made[table] ??= []).push(q);
    return q.builder;
  });
  return { client: { from } as unknown as DbTableClient, made };
}

const bizId = 'biz-uuid';
const plan = { id: 'plan-1', name_ru: 'Живой план', name_ky: null, name_en: null, visit_count: 9 };
const soldRow = {
  id: 'pkg-1', client_id: 'client-1', plan_id: 'plan-1', remaining_visits: 3, valid_until: '2026-12-31',
  purchased_at: '2026-12-01T05:00:00Z', created_at: '2026-12-01T05:00:00Z', sale_price: '1000.00', payment_method: 'card',
  branch_id: 'branch-1', visits_total: 5, client_name: 'Имя при продаже', sold_by: 'seller-1', kind: 'prepaid',
  service_id: 'svc-1', branch_ids: ['branch-1'], discount_type: 'percent', discount_value: '0.00',
  plan_name_ru: 'Стрижки 5', plan_name_ky: 'Чач 5', plan_name_en: null,
  cancelled_at: null, cancelled_by: null, cancel_reason: null, refund_amount: null,
};

describe('visitPackagesService: list', () => {
  test('no plans: an empty list without reading packages', async () => {
    const { client, made } = tables({ visit_package_plans: [{ data: [], error: null }] });
    expect(await listVisitPackages({ admin: client, bizId, query: {}, today: '2026-12-10' })).toEqual({ ok: true, data: { packages: [] } });
    expect(made.client_visit_packages).toBeUndefined();
  });

  test('a sold package shows the terms as sold, its seller, branch, service, status and refund preview', async () => {
    const { client, made } = tables({
      visit_package_plans: [{ data: [plan], error: null }],
      client_visit_packages: [{ data: [soldRow, { ...soldRow, id: 'pkg-2', client_id: null, client_name: null, kind: 'discount_card', sale_price: null,
        payment_method: null, remaining_visits: 0, plan_name_ru: null, discount_type: 'fixed_price', discount_value: '450' }], error: null }],
      profiles: [{ data: [{ id: 'client-1', full_name: 'Айгуль' }], error: null }, { data: [{ id: 'seller-1', full_name: 'Менеджер' }], error: null }],
      branches: [{ data: [{ id: 'branch-1', name: 'Центр' }], error: null }],
      services: [{ data: [{ id: 'svc-1', name_ru: 'Стрижка', name_ky: null, name_en: 'Haircut' }], error: null }],
      client_visit_package_uses: [{ data: [{ client_visit_package_id: 'pkg-1', visit_amount: '200.00' }, { client_visit_package_id: 'pkg-1', visit_amount: '200.00' }], error: null }],
    });
    const result = await listVisitPackages({ admin: client, bizId, query: { branchId: 'branch-1', status: 'all' }, today: '2026-12-10' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [first, second] = result.data.packages;
    expect(first).toMatchObject({
      client_name: 'Айгуль', plan_name_ru: 'Стрижки 5', plan_name_ky: 'Чач 5', kind: 'prepaid', sale_price: 1000, payment_method: 'card',
      branch_name: 'Центр', sold_by_name: 'Менеджер', service_name_ru: 'Стрижка', service_name_en: 'Haircut', visits_total: 5,
      status: 'active', refund_preview: 600, plan_visit_count: 9,
    });
    // A deleted account without a kept name: client_name null (the page says «Клиент удалён»); an old row falls back to the plan name.
    expect(second).toMatchObject({ client_id: null, client_name: null, kind: 'discount_card', plan_name_ru: 'Живой план', status: 'used_up',
      discount_type: 'fixed_price', discount_value: 450, refund_preview: 0 });
    // M6: the branch filter is the sale branch, in the query.
    expect(made.client_visit_packages[0].calls).toContainEqual(['eq', ['branch_id', 'branch-1']]);
    // Uses are read for the open prepaid packages only, reverted ones excluded.
    expect(made.client_visit_package_uses[0].calls).toContainEqual(['in', ['client_visit_package_id', ['pkg-1']]]);
    expect(made.client_visit_package_uses[0].calls).toContainEqual(['is', ['reverted_at', null]]);
  });

  test.each([
    ['active', [['is', ['cancelled_at', null]], ['gte', ['valid_until', '2026-12-10']], ['gt', ['remaining_visits', 0]]]],
    ['used_up', [['is', ['cancelled_at', null]], ['eq', ['remaining_visits', 0]]]],
    ['cancelled', [['not', ['cancelled_at', 'is', null]]]],
    ['expired', [['or', ['valid_until.lt.2026-12-10,remaining_visits.eq.0,cancelled_at.not.is.null']]]],
    // N1: the «Истёкшие» filter: expired with visits left, not cancelled — used up and cancelled are not in it.
    ['expired_only', [['is', ['cancelled_at', null]], ['lt', ['valid_until', '2026-12-10']], ['gt', ['remaining_visits', 0]]]],
  ] as const)('status %s filters in the query', async (status, expected) => {
    const { client, made } = tables({ visit_package_plans: [{ data: [plan], error: null }], client_visit_packages: [{ data: [], error: null }] });
    await listVisitPackages({ admin: client, bizId, query: { status }, today: '2026-12-10' });
    for (const call of expected) expect(made.client_visit_packages[0].calls).toContainEqual(call);
  });

  test('a read failure is a 500 with the fixed text, never the database text', async () => {
    const { client } = tables({ visit_package_plans: [{ data: null, error: { message: 'relation secret does not exist' } }] });
    const result = await listVisitPackages({ admin: client, bizId, query: {}, today: '2026-12-10' });
    expect(result).toMatchObject({ ok: false, status: 500 });
    expect(JSON.stringify(result)).not.toContain('secret');
  });
});

describe('visitPackagesService: rules shared with SQL', () => {
  test('status: cancelled, then used up, then expired', () => {
    const row = { cancelled_at: null, remaining_visits: 2, valid_until: '2026-12-10' };
    expect(soldPackageStatus(row, '2026-12-10')).toBe('active');
    expect(soldPackageStatus(row, '2026-12-11')).toBe('expired');
    expect(soldPackageStatus({ ...row, remaining_visits: 0 }, '2026-12-11')).toBe('used_up');
    expect(soldPackageStatus({ ...row, cancelled_at: '2026-12-01' }, '2026-12-01')).toBe('cancelled');
  });

  test('kind: the snapshot, else a price with visits is prepaid', () => {
    expect(soldPackageKind({ kind: 'discount_card', sale_price: 100, visits_total: 5 })).toBe('discount_card');
    expect(soldPackageKind({ kind: null, sale_price: 100, visits_total: 5 })).toBe('prepaid');
    expect(soldPackageKind({ kind: null, sale_price: null, visits_total: 5 })).toBe('discount_card');
  });

  test('refund (D2): prepaid = price - used; paid card = its share of the remaining visits; free card = 0', () => {
    const live = { valid_until: '2026-12-31' };
    expect(refundPreview({ ...live, cancelled_at: null, sale_price: 1000, kind: 'prepaid', visits_total: 3, remaining_visits: 2 }, 333.33, '2026-12-10')).toBe(666.67);
    expect(refundPreview({ ...live, cancelled_at: null, sale_price: 1000, kind: 'discount_card', visits_total: 3, remaining_visits: 2 }, 0, '2026-12-10')).toBe(666.67);
    expect(refundPreview({ ...live, cancelled_at: null, sale_price: null, kind: 'discount_card', visits_total: 3, remaining_visits: 2 }, 0, '2026-12-10')).toBe(0);
    expect(refundPreview({ ...live, cancelled_at: '2026-12-01', sale_price: 1000, kind: 'prepaid', visits_total: 3, remaining_visits: 0 }, 0, '2026-12-10')).toBeNull();
  });

  test('N8: an expired package refunds 0 (unused visits are forfeited); its last day still refunds', () => {
    const row = { cancelled_at: null, sale_price: 1000, kind: 'prepaid' as const, visits_total: 3, remaining_visits: 2, valid_until: '2026-12-10' };
    expect(refundPreview(row, 333.33, '2026-12-10')).toBe(666.67);
    expect(refundPreview(row, 333.33, '2026-12-11')).toBe(0);
    expect(refundPreview({ ...row, kind: 'discount_card' as const }, 0, '2026-12-11')).toBe(0);
  });
});

function rpcClient(response: Result) {
  return { rpc: jest.fn(async () => response), from: jest.fn() } as unknown as DbQueryClient & { rpc: jest.Mock };
}

describe('visitPackagesService: sale through sell_visit_package', () => {
  test('passes every input to the one SQL transaction and maps the sold package', async () => {
    const admin = rpcClient({ data: { replayed: false, package: soldRow }, error: null });
    const result = await sellVisitPackage({
      admin, bizId, clientId: 'client-1', actorId: 'seller-1', requestId: 'key-1',
      body: { plan_id: 'plan-1', payment_method: 'card', branch_id: 'branch-1', expected_price: 1000, client_phone: '+996 700 000 001' },
    });
    expect(admin.rpc).toHaveBeenCalledWith('sell_visit_package', {
      p_biz_id: bizId, p_actor_id: 'seller-1', p_client_id: 'client-1', p_plan_id: 'plan-1', p_payment_method: 'card',
      p_branch_id: 'branch-1', p_request_id: 'key-1', p_check_price: true, p_expected_price: 1000, p_client_email: null,
      p_client_phone: '+996 700 000 001',
    });
    expect(result).toEqual({ ok: true, data: { package: expect.objectContaining({ id: 'pkg-1', sale_price: 1000, kind: 'prepaid', visits_total: 5 }) } });
  });

  test('an older page without expected_price does not check the price; a replay says so', async () => {
    const admin = rpcClient({ data: { replayed: true, package: soldRow }, error: null });
    const result = await sellVisitPackage({ admin, bizId, clientId: 'client-1', actorId: 'seller-1', body: { plan_id: 'plan-1' } });
    expect(admin.rpc.mock.calls[0][1]).toMatchObject({ p_check_price: false, p_expected_price: null, p_request_id: null, p_branch_id: null });
    expect(result).toMatchObject({ ok: true, data: { replayed: true } });
  });

  test.each([
    ['PACKAGE_CLIENT_NOT_FOUND', 'P0002', 404, 'server.booking.packageClientNotFound'],
    ['PACKAGE_PLAN_NOT_FOUND', 'P0002', 404, 'server.booking.packagePlanUnavailable'],
    ['PACKAGE_PLAN_INACTIVE', 'P0001', 400, 'server.booking.packagePlanInactive'],
    ['PACKAGE_BRANCH_REQUIRED', '22023', 400, 'server.booking.packageBranchRequired'],
    ['PACKAGE_BRANCH_INVALID', '22023', 400, 'server.booking.packageBranchInvalid'],
    ['PACKAGE_SALE_REQUEST_REUSED', 'PT409', 409, 'server.booking.packageRequestUsedForOtherSale'],
    ['FINANCE_FORBIDDEN', '42501', 403, 'server.booking.packageForbidden'],
  ] as const)('%s answers %s with a fixed text and details.code', async (code, sqlstate, status, key) => {
    const admin = rpcClient({ data: null, error: { code: sqlstate, message: code } });
    const result = await sellVisitPackage({ admin, bizId, clientId: 'c', actorId: 'a', body: { plan_id: 'p' } });
    expect(result).toEqual({ ok: false, error: expect.any(String), status, message: serverBookingRu[key], details: { code } });
  });

  test('a changed price is 409 with the current price', async () => {
    const admin = rpcClient({ data: null, error: { code: 'PT409', message: 'PACKAGE_PRICE_CHANGED', details: '1500.00' } });
    const result = await sellVisitPackage({ admin, bizId, clientId: 'c', actorId: 'a', body: { plan_id: 'p', expected_price: 1000 } });
    expect(result).toMatchObject({ ok: false, status: 409, details: { code: 'PACKAGE_PRICE_CHANGED', price: 1500 } });
  });

  test('an unknown database failure is a 500 without its text', async () => {
    const admin = rpcClient({ data: null, error: { code: 'XX000', message: 'internal secret' } });
    const result = await sellVisitPackage({ admin, bizId, clientId: 'c', actorId: 'a', body: { plan_id: 'p' } });
    expect(result).toEqual({ ok: false, error: 'server', status: 500, message: serverBookingRu['server.booking.packageSaleFailed'] });
  });
});

describe('visitPackagesService: cancel through cancel_visit_package_sale', () => {
  test('returns the refund the database computed', async () => {
    const admin = rpcClient({ data: { packageId: 'pkg-1', refundAmount: '666.67', refundMethod: 'cash', cancelledAt: '2026-12-10T05:00:00Z', branchId: 'b', alreadyCancelled: false }, error: null });
    const result = await cancelVisitPackage({ admin, bizId, actorId: 'm', packageId: 'pkg-1', body: { reason: 'Ошибка', request_id: 'r-1', expected_refund: 666.67 } });
    expect(admin.rpc).toHaveBeenCalledWith('cancel_visit_package_sale', {
      p_biz_id: bizId, p_actor_id: 'm', p_package_id: 'pkg-1', p_reason: 'Ошибка', p_request_id: 'r-1', p_expected_refund: 666.67,
    });
    expect(result).toEqual({ ok: true, data: { package_id: 'pkg-1', status: 'cancelled', refund_amount: 666.67, refund_method: 'cash',
      cancelled_at: '2026-12-10T05:00:00Z', branch_id: 'b', already_cancelled: false } });
  });

  test('a moved refund is 409 with the new amount; other refusals are fixed texts', () => {
    expect(mapVisitPackageRpcError({ code: 'PT409', message: 'PACKAGE_REFUND_CHANGED', details: '333.34' }, 'x'))
      .toMatchObject({ status: 409, details: { code: 'PACKAGE_REFUND_CHANGED', refund: 333.34 } });
    expect(mapVisitPackageRpcError({ code: 'PT409', message: 'PACKAGE_CANCEL_REQUEST_REUSED' }, 'x')).toMatchObject({ status: 409 });
    expect(mapVisitPackageRpcError({ code: 'P0002', message: 'PACKAGE_NOT_FOUND' }, 'x')).toMatchObject({ status: 404 });
    expect(mapVisitPackageRpcError({ code: '22023', message: 'PACKAGE_CANCEL_REASON_REQUIRED' }, 'x')).toMatchObject({ status: 400 });
  });

  test('an unexpected answer shape is a 500', async () => {
    const admin = rpcClient({ data: { nope: true }, error: null });
    const result = await cancelVisitPackage({ admin, bizId, actorId: 'm', packageId: 'pkg-1', body: { reason: 'abc', request_id: 'r' } });
    expect(result).toMatchObject({ ok: false, status: 500 });
  });
});
