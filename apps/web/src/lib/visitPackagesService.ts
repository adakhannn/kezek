import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { formatInTimeZone } from 'date-fns-tz';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { reportDatabaseError } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import type { DbTableClient } from '@/lib/supabaseTypes';

export type VisitPackagesListQuery = {
  clientId?: string;
  branchId?: string;
  status?: 'active' | 'expired' | 'all';
};

export type SellVisitPackageBody = {
  plan_id: string;
  /** How a priced package was paid; cash when omitted. */
  payment_method?: 'cash' | 'card' | 'transfer';
  branch_id?: string;
};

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
};

const SOLD_PACKAGE_COLUMNS =
  'id, client_id, plan_id, remaining_visits, valid_until, purchased_at, created_at, sale_price, payment_method, branch_id, visits_total, client_name';

/**
 * Today in the business's own time zone (API-11): a package's term and expiry follow the
 * business calendar, not UTC (in Bishkek the UTC date is yesterday until 06:00).
 */
async function businessToday(admin: VisitPackagesAdminLike, bizId: string, now: Date): Promise<string> {
  try {
    const { data } = await admin.from('businesses').select('tz').eq('id', bizId).maybeSingle();
    return formatInTimeZone(now, resolveBusinessTimeZone(data?.tz), 'yyyy-MM-dd');
  } catch {
    // A failed lookup must not block a sale: the platform's home time zone is the default.
    return formatInTimeZone(now, resolveBusinessTimeZone(null), 'yyyy-MM-dd');
  }
}

/** Calendar arithmetic on a YYYY-MM-DD date, independent of the server's time zone. */
function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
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
    sale_price: row.sale_price == null ? null : Number(row.sale_price),
    payment_method: (row.payment_method ?? null) as 'cash' | 'card' | 'transfer' | null,
    branch_id: row.branch_id ?? null,
    visits_total: row.visits_total ?? null,
  };
}

export type VisitPackagesAdminLike = DbTableClient;

/**
 * The branch a sale is recorded in (the cash report counts it there): the one the seller chose, else the
 * plan's only branch, else the business's only active branch; otherwise none (shown apart in the report).
 */
async function resolveSaleBranch(
  admin: VisitPackagesAdminLike,
  bizId: string,
  requested: string | undefined,
  planBranchIds: string[] | null,
): Promise<{ ok: true; branchId: string | null } | { ok: false }> {
  if (requested) {
    const { data } = await admin.from('branches').select('id').eq('id', requested).eq('biz_id', bizId).maybeSingle();
    return data ? { ok: true, branchId: requested } : { ok: false };
  }
  if (planBranchIds && planBranchIds.length === 1) return { ok: true, branchId: planBranchIds[0] };
  const { data, error } = await admin.from('branches').select('id').eq('biz_id', bizId).eq('is_active', true).limit(2);
  if (error || !data || data.length !== 1) return { ok: true, branchId: null };
  return { ok: true, branchId: data[0].id };
}

/** The client's name at the sale: the package keeps it when the account is deleted. */
async function clientNameSnapshot(admin: VisitPackagesAdminLike, clientId: string): Promise<string | null> {
  try {
    const { data } = await admin.from('profiles').select('full_name').eq('id', clientId).maybeSingle();
    const name = data?.full_name?.trim();
    return name ? name.slice(0, 200) : null;
  } catch {
    return null;
  }
}

export type VisitPackagesResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: 'validation' | 'not_found' | 'server' | 'conflict';
      message: string;
      status: number;
      details?: string;
    };

export async function listVisitPackages(params: {
  admin: VisitPackagesAdminLike;
  bizId: string;
  query: VisitPackagesListQuery;
  today?: string;
}): Promise<
  VisitPackagesResult<{
    packages: Array<{
      id: string;
      client_id: string | null;
      client_name: string | null;
      plan_id: string;
      remaining_visits: number;
      valid_until: string;
      purchased_at: string;
      created_at: string;
      plan_name_ru: string | null;
      plan_name_ky: string | null;
      plan_name_en: string | null;
      plan_visit_count: number | null;
      sale_price: number | null;
      payment_method: 'cash' | 'card' | 'transfer' | null;
      visits_total: number | null;
    }>;
  }>
> {
  const today = params.today ?? (await businessToday(params.admin, params.bizId, new Date()));
  const { data: planRows, error: planError } = await params.admin
    .from('visit_package_plans')
    .select('id, name_ru, name_ky, name_en, visit_count, branch_ids')
    .eq('biz_id', params.bizId);

  if (planError) {
    return {
      ok: false,
      error: 'server',
      message: reportDatabaseError('VisitPackages', planError, 'Failed to load visit packages'),
      status: 500,
    };
  }

  const planIds = (planRows ?? []).map((plan) => plan.id);
  if (planIds.length === 0) {
    return {
      ok: true,
      data: { packages: [] },
    };
  }

  let packagesQuery = params.admin
    .from('client_visit_packages')
    .select(SOLD_PACKAGE_COLUMNS)
    .in('plan_id', planIds)
    .order('purchased_at', { ascending: false });

  if (params.query.clientId) {
    packagesQuery = packagesQuery.eq('client_id', params.query.clientId);
  }

  let packagesResult:
    | { data: ClientVisitPackageRow[] | null; error: { message: string } | null }
    | undefined;
  if (params.query.status === 'active') {
    packagesResult = await packagesQuery.gte('valid_until', today).gt('remaining_visits', 0);
  } else if (params.query.status === 'expired') {
    packagesResult = await packagesQuery.or(`valid_until.lt.${today},remaining_visits.eq.0`);
  } else {
    packagesResult = await packagesQuery;
  }

  if (packagesResult.error) {
    return {
      ok: false,
      error: 'server',
      message: 'Failed to load visit packages',
      details: packagesResult.error.message,
      status: 500,
    };
  }

  const planMap = new Map((planRows ?? []).map((plan) => [plan.id, plan] as const));
  const clientIds = [
    ...new Set((packagesResult.data ?? []).map((row) => row.client_id).filter((id): id is string => Boolean(id))),
  ];

  const profileResult =
    clientIds.length > 0
      ? await params.admin
          .from('profiles')
          .select('id, full_name')
          .in('id', clientIds)
      : {
          data: [] as Array<{ id: string; full_name: string | null }>,
          error: null,
        };

  if (profileResult.error) {
    return {
      ok: false,
      error: 'server',
      message: 'Failed to load visit packages',
      details: profileResult.error.message,
      status: 500,
    };
  }

  const nameByClientId = (profileResult.data ?? []).reduce<Record<string, string>>((acc, profile) => {
    if (profile.full_name) {
      acc[profile.id] = profile.full_name;
    }
    return acc;
  }, {});

  let packages = (packagesResult.data ?? []).map((row) => {
    const plan = planMap.get(row.plan_id);
    return {
      id: row.id,
      client_id: row.client_id,
      client_name: (row.client_id ? nameByClientId[row.client_id] : undefined) ?? row.client_name ?? null,
      plan_id: row.plan_id,
      remaining_visits: row.remaining_visits,
      valid_until: row.valid_until,
      purchased_at: row.purchased_at,
      created_at: row.created_at,
      plan_name_ru: plan?.name_ru ?? null,
      plan_name_ky: plan?.name_ky ?? null,
      plan_name_en: plan?.name_en ?? null,
      plan_visit_count: plan?.visit_count ?? null,
      sale_price: row.sale_price == null ? null : Number(row.sale_price),
      payment_method: (row.payment_method ?? null) as 'cash' | 'card' | 'transfer' | null,
      visits_total: row.visits_total ?? null,
      plan_branch_ids: plan?.branch_ids ?? null,
    };
  });

  if (params.query.branchId) {
    packages = packages.filter(
      (item) =>
        !item.plan_branch_ids ||
        item.plan_branch_ids.length === 0 ||
        item.plan_branch_ids.includes(params.query.branchId as string),
    );
  }

  return {
    ok: true,
    data: {
      packages: packages.map(({ plan_branch_ids: _, ...rest }) => rest),
    },
  };
}

export async function sellVisitPackage(params: {
  admin: VisitPackagesAdminLike;
  bizId: string;
  clientId: string;
  body: SellVisitPackageBody;
  /** Idempotency-Key of the sale attempt (API-11): a retry returns the package already sold. */
  requestId?: string | null;
  /** The manager who sells (client_visit_packages.sold_by). */
  actorId?: string | null;
  now?: Date;
}): Promise<
  VisitPackagesResult<{
    /** True when this request was already served: the package is the one sold before. */
    replayed?: boolean;
    package: ReturnType<typeof soldPackage>;
  }>
> {
  const { data: plan, error: planError } = await params.admin
    .from('visit_package_plans')
    .select('id, biz_id, visit_count, validity_days, is_active, price, branch_ids')
    .eq('id', params.body.plan_id)
    .eq('biz_id', params.bizId)
    .maybeSingle();

  if (planError || !plan) {
    return {
      ok: false,
      error: 'not_found',
      message: 'План пакета не найден или недоступен',
      status: 404,
    };
  }

  if (!plan.is_active) {
    return {
      ok: false,
      error: 'validation',
      message: 'План пакета деактивирован',
      status: 400,
    };
  }

  const branch = await resolveSaleBranch(params.admin, params.bizId, params.body.branch_id, plan.branch_ids);
  if (!branch.ok) {
    return { ok: false, error: 'validation', message: serverBookingRu['server.booking.packageBranchInvalid'], status: 400 };
  }

  const now = params.now ?? new Date();
  const today = await businessToday(params.admin, params.bizId, now);
  const validUntilDate = addDays(today, plan.validity_days);
  // A plan with a price is sold as a prepayment (20261219090000); a priceless plan stays a discount card.
  const salePrice = plan.price == null ? null : Number(plan.price);
  const clientName = await clientNameSnapshot(params.admin, params.clientId);

  const { data: sold, error: insertError } = await params.admin
    .from('client_visit_packages')
    .insert({
      client_id: params.clientId,
      plan_id: plan.id,
      remaining_visits: plan.visit_count,
      valid_until: validUntilDate,
      purchased_at: now.toISOString(),
      visits_total: plan.visit_count,
      branch_id: branch.branchId,
      client_name: clientName,
      sold_by: params.actorId ?? null,
      sale_price: salePrice,
      payment_method: salePrice == null ? null : params.body.payment_method ?? 'cash',
      ...(params.requestId ? { request_id: params.requestId } : {}),
    })
    .select(SOLD_PACKAGE_COLUMNS)
    .single();

  // The same sale request again (double click, retry after a lost answer): return what it sold.
  if (insertError?.code === '23505' && params.requestId) {
    const { data: existing } = await params.admin
      .from('client_visit_packages')
      .select(SOLD_PACKAGE_COLUMNS)
      .eq('request_id', params.requestId)
      .maybeSingle();
    if (existing && existing.client_id === params.clientId && existing.plan_id === plan.id) {
      return { ok: true, data: { replayed: true, package: soldPackage(existing) } };
    }
    return {
      ok: false,
      error: 'conflict',
      message: 'Этот запрос уже оформил другую продажу. Обновите страницу и повторите.',
      status: 409,
    };
  }

  if (insertError || !sold) {
    logError('VisitPackages', 'Visit package sale failed', insertError ?? { message: 'no row returned' });
    return {
      ok: false,
      error: 'server',
      message: 'Не удалось оформить пакет',
      status: 500,
    };
  }

  return {
    ok: true,
    data: {
      package: soldPackage(sold),
    },
  };
}
