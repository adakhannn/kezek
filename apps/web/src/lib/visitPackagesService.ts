import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { formatInTimeZone } from 'date-fns-tz';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { reportDatabaseError } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { sectionOffFailure } from '@/lib/sections/sectionOff';
import { nullableArg, type DbQueryClient, type DbTableClient } from '@/lib/supabaseTypes';

export type VisitPackagesListQuery = {
  clientId?: string;
  branchId?: string;
  /**
   * expired: everything not active (expired, used up or cancelled), kept for older clients;
   * expired_only: past the last day with visits left and not cancelled (the «Истёкшие» filter).
   */
  status?: 'active' | 'expired' | 'expired_only' | 'used_up' | 'cancelled' | 'all';
};

export type SellVisitPackageBody = {
  plan_id: string;
  /** How a priced package was paid; cash when omitted. */
  payment_method?: 'cash' | 'card' | 'transfer';
  branch_id?: string;
  /** The plan price the seller saw (null: a priceless plan). */
  expected_price?: number | null;
  /** The confirmed contact the desk found the client by. */
  client_phone?: string;
  client_email?: string;
};

export type CancelVisitPackageBody = {
  reason: string;
  request_id: string;
  expected_refund?: number;
};

export type VisitPackageKind = 'prepaid' | 'discount_card';
export type SoldPackageStatus = 'active' | 'expired' | 'used_up' | 'cancelled';
type PaymentMethod = 'cash' | 'card' | 'transfer';

type ClientVisitPackageRow = {
  id: string;
  /** Null once the client deleted the account (20261219090000): the sale stays. */
  client_id: string | null;
  plan_id: string;
  remaining_visits: number;
  valid_until: string;
  purchased_at: string;
  created_at: string;
  sale_price?: number | string | null;
  payment_method?: string | null;
  branch_id?: string | null;
  visits_total?: number | null;
  client_name?: string | null;
  sold_by?: string | null;
  // 20261227090000: the terms as sold (D1) and the cancellation (D2).
  kind?: string | null;
  service_id?: string | null;
  branch_ids?: string[] | null;
  discount_type?: string | null;
  discount_value?: number | string | null;
  plan_name_ru?: string | null;
  plan_name_ky?: string | null;
  plan_name_en?: string | null;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  cancel_reason?: string | null;
  refund_amount?: number | string | null;
};

const SOLD_PACKAGE_COLUMNS =
  'id, client_id, plan_id, remaining_visits, valid_until, purchased_at, created_at, sale_price, payment_method, branch_id, visits_total, client_name, sold_by, kind, service_id, branch_ids, discount_type, discount_value, plan_name_ru, plan_name_ky, plan_name_en, cancelled_at, cancelled_by, cancel_reason, refund_amount';

const money = (value: number | string | null | undefined) => (value == null ? null : Number(value));

/**
 * Today in the business's own time zone (API-11): a package's term and expiry follow the
 * business calendar, not UTC (in Bishkek the UTC date is yesterday until 06:00).
 */
async function businessToday(admin: DbTableClient, bizId: string, now: Date): Promise<string> {
  try {
    const { data } = await admin.from('businesses').select('tz').eq('id', bizId).maybeSingle();
    return formatInTimeZone(now, resolveBusinessTimeZone(data?.tz), 'yyyy-MM-dd');
  } catch {
    return formatInTimeZone(now, resolveBusinessTimeZone(null), 'yyyy-MM-dd');
  }
}

/** The kind of a sold package: its snapshot, else the rule the database uses (a price and a visit count). */
export function soldPackageKind(row: Pick<ClientVisitPackageRow, 'kind' | 'sale_price' | 'visits_total'>): VisitPackageKind {
  if (row.kind === 'prepaid' || row.kind === 'discount_card') return row.kind;
  return row.sale_price != null && (row.visits_total ?? 0) > 0 ? 'prepaid' : 'discount_card';
}

/** cancelled, then used up (no visits left), then expired (past its last day in the business calendar). */
export function soldPackageStatus(
  row: Pick<ClientVisitPackageRow, 'cancelled_at' | 'remaining_visits' | 'valid_until'>,
  today: string,
): SoldPackageStatus {
  if (row.cancelled_at) return 'cancelled';
  if (row.remaining_visits <= 0) return 'used_up';
  if (row.valid_until < today) return 'expired';
  return 'active';
}

/**
 * What cancelling the sale would refund now (D2, the same rule as cancel_visit_package_sale): prepaid -> the sale
 * price minus the value of its visits that were not reverted; a paid card -> its share of the remaining visits;
 * a free card -> 0; an expired package -> 0 (N8: its unused visits are forfeited). Null once cancelled.
 */
export function refundPreview(
  row: Pick<ClientVisitPackageRow, 'cancelled_at' | 'sale_price' | 'kind' | 'visits_total' | 'remaining_visits' | 'valid_until'>,
  usedAmount: number,
  today: string,
): number | null {
  if (row.cancelled_at) return null;
  const price = money(row.sale_price);
  if (price == null) return 0;
  if (row.valid_until < today) return 0;
  if (soldPackageKind(row) === 'prepaid') return Math.max(0, Math.round((price - usedAmount) * 100) / 100);
  const total = Math.max(row.visits_total ?? 1, 1);
  return Math.max(0, Math.min(price, Math.round((price * row.remaining_visits * 100) / total) / 100));
}

function soldPackage(row: ClientVisitPackageRow) {
  return {
    id: row.id,
    client_id: row.client_id,
    plan_id: row.plan_id,
    remaining_visits: row.remaining_visits,
    valid_until: row.valid_until,
    purchased_at: row.purchased_at,
    created_at: row.created_at,
    sale_price: money(row.sale_price),
    payment_method: (row.payment_method ?? null) as PaymentMethod | null,
    branch_id: row.branch_id ?? null,
    visits_total: row.visits_total ?? null,
    kind: soldPackageKind(row),
  };
}

export type VisitPackagesResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: 'validation' | 'not_found' | 'server' | 'conflict' | 'forbidden' | 'section_off';
      message: string;
      status: number;
      details?: Record<string, unknown>;
    };

type NamedRow = { id: string; full_name?: string | null; name?: string | null };

async function namesById(admin: DbTableClient, table: 'profiles' | 'branches', ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const columns = table === 'profiles' ? 'id, full_name' : 'id, name';
  const { data, error } = (await admin.from(table).select(columns).in('id', unique)) as unknown as {
    data: NamedRow[] | null;
    error: unknown;
  };
  if (error) throw error;
  const result = new Map<string, string>();
  for (const row of data ?? []) {
    const name = (row.full_name ?? row.name ?? '').trim();
    if (name) result.set(row.id, name);
  }
  return result;
}

export type SoldPackageListItem = {
  id: string;
  client_id: string | null;
  /** Null when there is no name: the page shows «Клиент удалён» (no account) or «Без имени». */
  client_name: string | null;
  plan_id: string;
  plan_name_ru: string | null;
  plan_name_ky: string | null;
  plan_name_en: string | null;
  kind: VisitPackageKind;
  discount_type: 'percent' | 'fixed_price' | null;
  discount_value: number | null;
  service_id: string | null;
  service_name_ru: string | null;
  service_name_ky: string | null;
  service_name_en: string | null;
  branch_ids: string[] | null;
  visits_total: number | null;
  remaining_visits: number;
  valid_until: string;
  purchased_at: string;
  created_at: string;
  sale_price: number | null;
  payment_method: PaymentMethod | null;
  branch_id: string | null;
  branch_name: string | null;
  sold_by: string | null;
  sold_by_name: string | null;
  status: SoldPackageStatus;
  refund_preview: number | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  cancelled_by_name: string | null;
  refund_amount: number | null;
  /** Deprecated: the plan's live visit count; render visits_total. */
  plan_visit_count: number | null;
};

export async function listVisitPackages(params: {
  admin: DbTableClient;
  bizId: string;
  query: VisitPackagesListQuery;
  today?: string;
}): Promise<VisitPackagesResult<{ packages: SoldPackageListItem[] }>> {
  const fallback = serverBookingRu['server.booking.packagesLoadFailed'];
  const today = params.today ?? (await businessToday(params.admin, params.bizId, new Date()));
  const { data: planRows, error: planError } = await params.admin
    .from('visit_package_plans')
    .select('id, name_ru, name_ky, name_en, visit_count')
    .eq('biz_id', params.bizId);

  if (planError) {
    return { ok: false, error: 'server', message: reportDatabaseError('VisitPackages', planError, fallback), status: 500 };
  }

  const planIds = (planRows ?? []).map((plan) => plan.id);
  if (planIds.length === 0) return { ok: true, data: { packages: [] } };

  let packagesQuery = params.admin
    .from('client_visit_packages')
    .select(SOLD_PACKAGE_COLUMNS)
    .in('plan_id', planIds)
    .order('purchased_at', { ascending: false });

  if (params.query.clientId) packagesQuery = packagesQuery.eq('client_id', params.query.clientId);
  // M6: the branch where the package was sold (its cash), as in the finance report.
  if (params.query.branchId) packagesQuery = packagesQuery.eq('branch_id', params.query.branchId);
  switch (params.query.status) {
    case 'active':
      packagesQuery = packagesQuery.is('cancelled_at', null).gte('valid_until', today).gt('remaining_visits', 0);
      break;
    case 'used_up':
      packagesQuery = packagesQuery.is('cancelled_at', null).eq('remaining_visits', 0);
      break;
    case 'cancelled':
      packagesQuery = packagesQuery.not('cancelled_at', 'is', null);
      break;
    case 'expired':
      packagesQuery = packagesQuery.or(`valid_until.lt.${today},remaining_visits.eq.0,cancelled_at.not.is.null`);
      break;
    case 'expired_only':
      // N1: only packages that ran out of time with visits left; used up and cancelled have their own filters.
      packagesQuery = packagesQuery.is('cancelled_at', null).lt('valid_until', today).gt('remaining_visits', 0);
      break;
    default:
      break;
  }

  const packagesResult = (await packagesQuery) as unknown as { data: ClientVisitPackageRow[] | null; error: unknown };
  if (packagesResult.error) {
    return { ok: false, error: 'server', message: reportDatabaseError('VisitPackages', packagesResult.error, fallback), status: 500 };
  }
  const rows = packagesResult.data ?? [];

  let clientNames: Map<string, string>;
  let staffNames: Map<string, string>;
  let branchNames: Map<string, string>;
  let services: Map<string, { name_ru: string | null; name_ky: string | null; name_en: string | null }>;
  const usedByPackage = new Map<string, number>();
  try {
    clientNames = await namesById(params.admin, 'profiles', rows.map((row) => row.client_id ?? ''));
    staffNames = await namesById(params.admin, 'profiles', rows.flatMap((row) => [row.sold_by ?? '', row.cancelled_by ?? '']));
    branchNames = await namesById(params.admin, 'branches', rows.map((row) => row.branch_id ?? ''));
    const serviceIds = [...new Set(rows.map((row) => row.service_id).filter((id): id is string => Boolean(id)))];
    services = new Map();
    if (serviceIds.length) {
      const { data, error } = await params.admin.from('services').select('id, name_ru, name_ky, name_en').in('id', serviceIds);
      if (error) throw error;
      for (const service of data ?? []) {
        services.set(service.id, { name_ru: service.name_ru ?? null, name_ky: service.name_ky ?? null, name_en: service.name_en ?? null });
      }
    }
    const prepaidOpen = rows.filter((row) => !row.cancelled_at && soldPackageKind(row) === 'prepaid').map((row) => row.id);
    if (prepaidOpen.length) {
      const { data, error } = await params.admin
        .from('client_visit_package_uses')
        .select('client_visit_package_id, visit_amount')
        .in('client_visit_package_id', prepaidOpen)
        .is('reverted_at', null);
      if (error) throw error;
      for (const use of data ?? []) {
        usedByPackage.set(use.client_visit_package_id, (usedByPackage.get(use.client_visit_package_id) ?? 0) + Number(use.visit_amount ?? 0));
      }
    }
  } catch (error) {
    return { ok: false, error: 'server', message: reportDatabaseError('VisitPackages', error, fallback), status: 500 };
  }

  const planMap = new Map((planRows ?? []).map((plan) => [plan.id, plan] as const));
  const packages: SoldPackageListItem[] = rows.map((row) => {
    const plan = planMap.get(row.plan_id);
    const service = row.service_id ? services.get(row.service_id) : undefined;
    return {
      id: row.id,
      client_id: row.client_id,
      client_name: (row.client_id ? clientNames.get(row.client_id) : undefined) ?? (row.client_name?.trim() || null),
      plan_id: row.plan_id,
      plan_name_ru: row.plan_name_ru ?? plan?.name_ru ?? null,
      plan_name_ky: row.plan_name_ru ? row.plan_name_ky ?? null : plan?.name_ky ?? null,
      plan_name_en: row.plan_name_ru ? row.plan_name_en ?? null : plan?.name_en ?? null,
      kind: soldPackageKind(row),
      discount_type: (row.discount_type ?? null) as 'percent' | 'fixed_price' | null,
      discount_value: money(row.discount_value),
      service_id: row.service_id ?? null,
      service_name_ru: service?.name_ru ?? null,
      service_name_ky: service?.name_ky ?? null,
      service_name_en: service?.name_en ?? null,
      branch_ids: row.branch_ids ?? null,
      visits_total: row.visits_total ?? null,
      remaining_visits: row.remaining_visits,
      valid_until: row.valid_until,
      purchased_at: row.purchased_at,
      created_at: row.created_at,
      sale_price: money(row.sale_price),
      payment_method: (row.payment_method ?? null) as PaymentMethod | null,
      branch_id: row.branch_id ?? null,
      branch_name: row.branch_id ? branchNames.get(row.branch_id) ?? null : null,
      sold_by: row.sold_by ?? null,
      sold_by_name: row.sold_by ? staffNames.get(row.sold_by) ?? null : null,
      status: soldPackageStatus(row, today),
      refund_preview: refundPreview(row, usedByPackage.get(row.id) ?? 0, today),
      cancelled_at: row.cancelled_at ?? null,
      cancel_reason: row.cancel_reason ?? null,
      cancelled_by_name: row.cancelled_by ? staffNames.get(row.cancelled_by) ?? null : null,
      refund_amount: money(row.refund_amount),
      plan_visit_count: plan?.visit_count ?? null,
    };
  });

  return { ok: true, data: { packages } };
}

type RpcError = { code?: string; message?: string; details?: string | null } | null;

/** A sale/cancel refusal of the database as a fixed localized message; the database text only goes to the log. */
export function mapVisitPackageRpcError(
  error: RpcError,
  fallback: string,
): { error: 'validation' | 'not_found' | 'conflict' | 'forbidden' | 'server' | 'section_off'; status: number; message: string; details?: Record<string, unknown> } {
  const text = error?.message ?? '';
  const has = (code: string) => text.includes(code);
  const ru = serverBookingRu;
  const off = sectionOffFailure(error, 'visit_packages');
  if (off) return { error: off.error, status: off.status, message: off.message, details: off.details };
  if (has('PACKAGE_PRICE_CHANGED')) {
    const price = error?.details ? Number(error.details) : null;
    return {
      error: 'conflict',
      status: 409,
      message: ru['server.booking.packagePriceChanged'],
      details: { code: 'PACKAGE_PRICE_CHANGED', price: price != null && Number.isFinite(price) ? price : null },
    };
  }
  if (has('PACKAGE_REFUND_CHANGED')) {
    const refund = error?.details ? Number(error.details) : null;
    return {
      error: 'conflict',
      status: 409,
      message: ru['server.booking.packageRefundChanged'],
      details: { code: 'PACKAGE_REFUND_CHANGED', refund: refund != null && Number.isFinite(refund) ? refund : null },
    };
  }
  const fixed: Array<[string, 'validation' | 'not_found' | 'conflict' | 'forbidden', number, string]> = [
    ['PACKAGE_SALE_REQUEST_REUSED', 'conflict', 409, ru['server.booking.packageRequestUsedForOtherSale']],
    ['PACKAGE_CANCEL_REQUEST_REUSED', 'conflict', 409, ru['server.booking.packageCancelRequestReused']],
    // S5: a visit on this package is still pending in an open shift; close that shift first.
    ['PACKAGE_VISIT_PENDING', 'conflict', 409, ru['server.booking.packageVisitPending']],
    ['PACKAGE_CLIENT_NOT_FOUND', 'not_found', 404, ru['server.booking.packageClientNotFound']],
    ['PACKAGE_PLAN_NOT_FOUND', 'not_found', 404, ru['server.booking.packagePlanUnavailable']],
    ['PACKAGE_NOT_FOUND', 'not_found', 404, ru['server.booking.packageNotFound']],
    ['PACKAGE_PLAN_INACTIVE', 'validation', 400, ru['server.booking.packagePlanInactive']],
    ['PACKAGE_BRANCH_REQUIRED', 'validation', 400, ru['server.booking.packageBranchRequired']],
    ['PACKAGE_BRANCH_INVALID', 'validation', 400, ru['server.booking.packageBranchInvalid']],
    ['PACKAGE_CANCEL_REASON_REQUIRED', 'validation', 400, ru['server.booking.packageCancelReasonRequired']],
    ['PACKAGE_SALE_INVALID', 'validation', 400, ru['server.booking.packageSaleInvalid']],
    ['FINANCE_FORBIDDEN', 'forbidden', 403, ru['server.booking.packageForbidden']],
  ];
  for (const [code, kind, status, message] of fixed) {
    if (has(code)) return { error: kind, status, message, details: { code } };
  }
  if (error?.code === '42501') return { error: 'forbidden', status: 403, message: ru['server.booking.packageForbidden'], details: { code: 'FINANCE_FORBIDDEN' } };
  // S4: the 5 s lock_timeout of the sale/cancel (another operation holds the plan or the package): retryable.
  if (error?.code === '55P03') return { error: 'conflict', status: 409, message: ru['server.booking.packageBusy'], details: { code: 'PACKAGE_BUSY' } };
  return { error: 'server', status: 500, message: fallback };
}

/** Whether this sale attempt (Idempotency-Key) already sold a package; sell_visit_package then only repeats its answer. */
export async function isPackageSold(admin: DbQueryClient, requestId: string): Promise<boolean> {
  const { data } = await admin.from('client_visit_packages').select('id').eq('request_id', requestId).maybeSingle();
  return Boolean(data);
}

export async function sellVisitPackage(params: {
  admin: DbQueryClient;
  bizId: string;
  clientId: string;
  body: SellVisitPackageBody;
  /** Idempotency-Key of the sale attempt (API-11): a retry returns the package already sold. */
  requestId?: string | null;
  /** The manager who sells (client_visit_packages.sold_by). */
  actorId: string;
}): Promise<
  VisitPackagesResult<{
    /** True when this request was already served: the package is the one sold before. */
    replayed?: boolean;
    package: ReturnType<typeof soldPackage>;
  }>
> {
  const fallback = serverBookingRu['server.booking.packageSaleFailed'];
  const checkPrice = params.body.expected_price !== undefined;
  // Every rule of the sale lives in one transaction of sell_visit_package (20261227090000): the client of the
  // business, the branch, the expected price, idempotency, the term in the business calendar.
  const { data, error } = await params.admin.rpc('sell_visit_package', {
    p_biz_id: params.bizId,
    p_actor_id: params.actorId,
    p_client_id: params.clientId,
    p_plan_id: params.body.plan_id,
    p_payment_method: nullableArg(params.body.payment_method),
    p_branch_id: nullableArg(params.body.branch_id),
    p_request_id: nullableArg(params.requestId),
    p_check_price: checkPrice,
    p_expected_price: nullableArg(params.body.expected_price),
    p_client_email: nullableArg(params.body.client_email),
    p_client_phone: nullableArg(params.body.client_phone),
  });
  if (error) {
    const failure = mapVisitPackageRpcError(error, fallback);
    if (failure.status === 500) logError('VisitPackages', 'sell_visit_package failed', error);
    return { ok: false, ...failure };
  }
  const result = data as { replayed?: boolean; package?: ClientVisitPackageRow } | null;
  if (!result?.package?.id) {
    logError('VisitPackages', 'sell_visit_package returned an unexpected shape', { data });
    return { ok: false, error: 'server', message: fallback, status: 500 };
  }
  return {
    ok: true,
    data: { ...(result.replayed ? { replayed: true } : {}), package: soldPackage(result.package) },
  };
}

export type CancelledVisitPackage = {
  package_id: string;
  status: 'cancelled';
  refund_amount: number;
  refund_method: PaymentMethod | null;
  cancelled_at: string;
  branch_id: string | null;
  already_cancelled: boolean;
};

export async function cancelVisitPackage(params: {
  admin: DbQueryClient;
  bizId: string;
  actorId: string;
  packageId: string;
  body: CancelVisitPackageBody;
}): Promise<VisitPackagesResult<CancelledVisitPackage>> {
  const fallback = serverBookingRu['server.booking.packageCancelFailed'];
  const { data, error } = await params.admin.rpc('cancel_visit_package_sale', {
    p_biz_id: params.bizId,
    p_actor_id: params.actorId,
    p_package_id: params.packageId,
    p_reason: params.body.reason,
    p_request_id: params.body.request_id,
    p_expected_refund: nullableArg(params.body.expected_refund),
  });
  if (error) {
    const failure = mapVisitPackageRpcError(error, fallback);
    if (failure.status === 500) logError('VisitPackages', 'cancel_visit_package_sale failed', error);
    return { ok: false, ...failure };
  }
  const result = data as {
    packageId?: string;
    refundAmount?: number | string;
    refundMethod?: string | null;
    cancelledAt?: string;
    branchId?: string | null;
    alreadyCancelled?: boolean;
  } | null;
  if (!result || typeof result.packageId !== 'string' || result.refundAmount == null || !result.cancelledAt) {
    logError('VisitPackages', 'cancel_visit_package_sale returned an unexpected shape', { data });
    return { ok: false, error: 'server', message: fallback, status: 500 };
  }
  return {
    ok: true,
    data: {
      package_id: result.packageId,
      status: 'cancelled',
      refund_amount: Number(result.refundAmount),
      refund_method: (result.refundMethod ?? null) as PaymentMethod | null,
      cancelled_at: result.cancelledAt,
      branch_id: result.branchId ?? null,
      already_cancelled: Boolean(result.alreadyCancelled),
    },
  };
}
