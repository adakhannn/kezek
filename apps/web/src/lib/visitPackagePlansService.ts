import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { reportDatabaseError } from '@/lib/apiErrorHandler';
import { sectionOffFailure } from '@/lib/sections/sectionOff';
import type { DbTableClient, DbUpdate } from '@/lib/supabaseTypes';
import { visitPackageCardTermsProblem } from '@/lib/validation/schemas';

export type VisitPackagePlanRow = {
  id: string;
  biz_id: string;
  name_ru: string;
  name_ky: string | null;
  name_en: string | null;
  visit_count: number;
  validity_days: number;
  discount_type: 'percent' | 'fixed_price';
  discount_value: number | string;
  service_id: string | null;
  branch_ids: string[] | null;
  /** Sale price (prepayment, 20261219090000); null: a discount card. */
  price?: number | string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type VisitPackagePlanCreateBody = {
  name_ru: string;
  name_ky?: string | null;
  name_en?: string | null;
  visit_count: number;
  validity_days: number;
  /** Required for a discount card; a prepaid plan without it is stored as percent 0. */
  discount_type?: 'percent' | 'fixed_price';
  discount_value?: number;
  service_id?: string | null;
  branch_ids?: string[] | null;
  price?: number | null;
};

export type VisitPackagePlanPatchBody = Partial<VisitPackagePlanCreateBody> & {
  is_active?: boolean;
};

export type VisitPackagePlansAdminLike = DbTableClient;

export type VisitPackagePlansResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: 'server' | 'not_found' | 'validation' | 'section_off';
      message: string;
      status: number;
      details?: Record<string, unknown>;
    };

type Failure = Extract<VisitPackagePlansResult<never>, { ok: false }>;

const PLAN_MESSAGES = {
  PLAN_DISCOUNT_REQUIRED: 'server.booking.planDiscountRequired',
  PLAN_DISCOUNT_INVALID: 'server.booking.planDiscountInvalid',
  PLAN_SERVICE_INVALID: 'server.booking.planServiceInvalid',
  PLAN_BRANCH_INVALID: 'server.booking.planBranchInvalid',
} as const;

function planValidation(code: keyof typeof PLAN_MESSAGES): Failure {
  return { ok: false, error: 'validation', status: 400, message: serverBookingRu[PLAN_MESSAGES[code]], details: { code } };
}

/** A CHECK of visit_package_plans (23514) is the user's input, not a server fault. */
function planWriteFailure(error: unknown, fallback: string): Failure {
  const off = sectionOffFailure(error as { message?: string } | null, 'visit_packages');
  if (off) return off;
  const code = (error as { code?: string } | null)?.code;
  if (code === '23514') {
    // visit_package_plans_card_discount_check / _percent_check / _price_range: the terms the user typed.
    return planValidation('PLAN_DISCOUNT_INVALID');
  }
  return { ok: false, error: 'server', message: reportDatabaseError('VisitPackagePlans', error, fallback), status: 500 };
}

function mapVisitPackagePlan(row: VisitPackagePlanRow) {
  return {
    id: row.id,
    biz_id: row.biz_id,
    name_ru: row.name_ru,
    name_ky: row.name_ky ?? null,
    name_en: row.name_en ?? null,
    visit_count: row.visit_count,
    validity_days: row.validity_days,
    discount_type: row.discount_type,
    discount_value: Number(row.discount_value),
    service_id: row.service_id ?? null,
    branch_ids: row.branch_ids ?? null,
    price: row.price == null ? null : Number(row.price),
    is_active: row.is_active,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function buildVisitPackagePlanUpdate(body: VisitPackagePlanPatchBody) {
  const update: DbUpdate<'visit_package_plans'> = {};

  if (body.name_ru !== undefined) update.name_ru = body.name_ru;
  if (body.name_ky !== undefined) update.name_ky = body.name_ky;
  if (body.name_en !== undefined) update.name_en = body.name_en;
  if (body.visit_count !== undefined) update.visit_count = body.visit_count;
  if (body.validity_days !== undefined) update.validity_days = body.validity_days;
  if (body.discount_type !== undefined) update.discount_type = body.discount_type;
  if (body.discount_value !== undefined) update.discount_value = body.discount_value;
  if (body.service_id !== undefined) update.service_id = body.service_id;
  if (body.branch_ids !== undefined) update.branch_ids = body.branch_ids;
  // A PATCH without price keeps it; null makes the plan a discount card again for new sales.
  if (body.price !== undefined) update.price = body.price;
  if (body.is_active !== undefined) update.is_active = body.is_active;

  return update;
}

/**
 * A PATCH that only switches the plan off or renames it: allowed without the paid feature
 * (a business that lost the tariff can still tidy its plans; sold packages are untouched).
 */
export function isPlanTidyOnlyPatch(body: VisitPackagePlanPatchBody): boolean {
  const keys = Object.keys(body) as Array<keyof VisitPackagePlanPatchBody>;
  return keys.every((key) =>
    key === 'name_ru' || key === 'name_ky' || key === 'name_en' || (key === 'is_active' && body.is_active === false),
  );
}

/** The plan's service and branches must be of this business (WEB H4); branches must be active. */
async function checkPlanScope(
  admin: VisitPackagePlansAdminLike,
  bizId: string,
  terms: { service_id?: string | null; branch_ids?: string[] | null },
): Promise<Failure | null> {
  if (terms.service_id) {
    const { data, error } = await admin.from('services').select('id').eq('id', terms.service_id).eq('biz_id', bizId).maybeSingle();
    if (error) return planWriteFailure(error, 'Failed to check the plan service');
    if (!data) return planValidation('PLAN_SERVICE_INVALID');
  }
  const branchIds = [...new Set(terms.branch_ids ?? [])];
  if (branchIds.length > 0) {
    const { data, error } = await admin.from('branches').select('id').eq('biz_id', bizId).eq('is_active', true).in('id', branchIds);
    if (error) return planWriteFailure(error, 'Failed to check the plan branches');
    if ((data ?? []).length !== branchIds.length) return planValidation('PLAN_BRANCH_INVALID');
  }
  return null;
}

export async function listVisitPackagePlans(params: {
  admin: VisitPackagePlansAdminLike;
  bizId: string;
}): Promise<VisitPackagePlansResult<{ plans: ReturnType<typeof mapVisitPackagePlan>[] }>> {
  const { data, error } = await params.admin
    .from('visit_package_plans')
    .select('*')
    .eq('biz_id', params.bizId)
    .order('created_at', { ascending: false });

  if (error) {
    return {
      ok: false,
      error: 'server',
      message: reportDatabaseError('VisitPackagePlans', error, 'Failed to load visit package plans'),
      status: 500,
    };
  }

  return {
    ok: true,
    data: {
      plans: (data ?? []).map(mapVisitPackagePlan),
    },
  };
}

export async function createVisitPackagePlan(params: {
  admin: VisitPackagePlansAdminLike;
  bizId: string;
  body: VisitPackagePlanCreateBody;
}): Promise<
  VisitPackagePlansResult<{
    plan: {
      id: string;
      name_ru: string;
      visit_count: number;
      validity_days: number;
      discount_type: 'percent' | 'fixed_price';
      discount_value: number;
      price: number | null;
      is_active: boolean;
      created_at: string;
    };
  }>
> {
  const problem = visitPackageCardTermsProblem(params.body);
  if (problem) return planValidation(problem);
  const scope = await checkPlanScope(params.admin, params.bizId, params.body);
  if (scope) return scope;

  const { data, error } = await params.admin
    .from('visit_package_plans')
    .insert({
      biz_id: params.bizId,
      name_ru: params.body.name_ru,
      name_ky: params.body.name_ky ?? null,
      name_en: params.body.name_en ?? null,
      visit_count: params.body.visit_count,
      validity_days: params.body.validity_days,
      // A prepaid plan has no discount (the visit is paid from the package); stored as percent 0.
      discount_type: params.body.discount_type ?? 'percent',
      discount_value: params.body.discount_value ?? 0,
      service_id: params.body.service_id ?? null,
      branch_ids: params.body.branch_ids?.length ? [...new Set(params.body.branch_ids)] : null,
      price: params.body.price ?? null,
      is_active: true,
    })
    .select('id, name_ru, visit_count, validity_days, discount_type, discount_value, price, is_active, created_at')
    .single();

  if (error || !data) {
    return planWriteFailure(error, 'Failed to create visit package plan');
  }

  return {
    ok: true,
    data: {
      plan: {
        id: data.id,
        name_ru: data.name_ru,
        visit_count: data.visit_count,
        validity_days: data.validity_days,
        discount_type: data.discount_type,
        discount_value: Number(data.discount_value),
        price: data.price == null ? null : Number(data.price),
        is_active: data.is_active,
        created_at: data.created_at,
      },
    },
  };
}

export async function updateVisitPackagePlan(params: {
  admin: VisitPackagePlansAdminLike;
  planId: string;
  bizId: string;
  body: VisitPackagePlanPatchBody;
}): Promise<
  VisitPackagePlansResult<
    | { plan_id: string; updated: false }
    | {
        plan: {
          id: string;
          name_ru: string;
          is_active: boolean;
          updated_at: string;
        };
      }
  >
> {
  const { data: current, error: loadError } = await params.admin
    .from('visit_package_plans')
    .select('id, biz_id, discount_type, discount_value, price, service_id, branch_ids')
    .eq('id', params.planId)
    .eq('biz_id', params.bizId)
    .maybeSingle();

  if (loadError) {
    return {
      ok: false,
      error: 'server',
      message: reportDatabaseError('VisitPackagePlans', loadError, 'Failed to load visit package plan'),
      status: 500,
    };
  }
  if (!current) {
    return { ok: false, error: 'not_found', message: serverBookingRu['server.booking.packagePlanNotFoundOrForbidden'], status: 404 };
  }

  const update = buildVisitPackagePlanUpdate(params.body);
  if (Object.keys(update).length === 0) {
    return { ok: true, data: { plan_id: params.planId, updated: false } };
  }

  // The plan as it will be (WEB H3): a card left without a valid discount is refused before the write.
  // A prepaid plan stores percent 0 as a placeholder: turning it into a card asks for a discount, not "invalid 0".
  const storedDiscount = current.price == null;
  const merged = {
    price: update.price !== undefined ? update.price : current.price == null ? null : Number(current.price),
    discount_type: update.discount_type ?? (storedDiscount ? current.discount_type : undefined),
    discount_value: update.discount_value ?? (storedDiscount ? Number(current.discount_value) : undefined),
  };
  // S8 (20261227090200): checked only when the PATCH changes the terms, as the database trigger does, so a legacy card
  // plan without a discount can still be renamed or switched off (a form that echoes the stored terms is not a change).
  const storedPrice = current.price == null ? null : Number(current.price);
  const termsChanged = merged.price !== storedPrice
    || (update.discount_type !== undefined && update.discount_type !== current.discount_type)
    || (update.discount_value !== undefined && Number(update.discount_value) !== Number(current.discount_value));
  const problem = termsChanged ? visitPackageCardTermsProblem(merged) : null;
  if (problem) return planValidation(problem);
  const scope = await checkPlanScope(params.admin, params.bizId, {
    service_id: params.body.service_id !== undefined ? params.body.service_id : null,
    branch_ids: params.body.branch_ids !== undefined ? params.body.branch_ids : null,
  });
  if (scope) return scope;
  if (update.branch_ids) update.branch_ids = update.branch_ids.length ? [...new Set(update.branch_ids)] : null;

  const { data, error } = await params.admin
    .from('visit_package_plans')
    .update(update)
    .eq('id', params.planId)
    .eq('biz_id', params.bizId)
    .select('id, name_ru, is_active, updated_at')
    .single();

  if (error || !data) {
    return planWriteFailure(error, 'Failed to update visit package plan');
  }

  return {
    ok: true,
    data: {
      plan: {
        id: data.id,
        name_ru: data.name_ru,
        is_active: data.is_active,
        updated_at: data.updated_at,
      },
    },
  };
}
