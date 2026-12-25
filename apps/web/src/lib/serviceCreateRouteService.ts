import { isBusinessAudience, type BusinessAudience } from '@shared-client/audience';
import { isUuid } from '@shared-client/validation';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import { INVALID_AUDIENCE_CODE, INVALID_AUDIENCE_MESSAGE } from '@/lib/audienceParam';
import { logError } from '@/lib/log';
import { INVALID_SPECIALTY_CODE, INVALID_SPECIALTY_MESSAGE, parseSpecialtyField, specialtyIdBySlug } from '@/lib/specialtyParam';
import type { DbTableClient } from '@/lib/supabaseTypes';

export type ServiceCreateBody = {
  name_ru: string;
  name_ky?: string | null;
  name_en?: string | null;
  duration_min: number;
  price_from: number;
  price_to: number;
  active?: boolean;
  branch_ids?: string[];
  branch_id?: string | null;
  /** Who the service is for (docs/AUDIENCE_SPLIT.md); written into every branch copy. Default `all`. */
  audience?: BusinessAudience;
  /** The rankings' specialty slug (docs/RATINGS_V2.md §3); written into every branch copy. null/omitted = none. */
  specialty?: string | null;
  /** Masters who do the service: each gets the copy of the branch they work in. Without it nobody does the service yet. */
  staff_ids?: string[] | null;
};

export type ServiceCreateAdminLike = DbTableClient;

const MAX_MASTERS = 200;

export type ServiceCreateResult =
  /** `masters_linked`: how many masters do the service now; null when they could not be saved (the service is saved). */
  | { ok: true; data: { count: number; ids: string[]; masters_linked: number | null } }
  | {
      ok: false;
      error: 'validation' | typeof INVALID_AUDIENCE_CODE | typeof INVALID_SPECIALTY_CODE;
      message: string;
      status: number;
      details?: Record<string, unknown>;
    };

export async function createServiceRouteEntry(params: {
  admin: ServiceCreateAdminLike;
  bizId: string;
  body: ServiceCreateBody;
}): Promise<ServiceCreateResult> {
  const { admin, bizId, body } = params;

  const name = (body.name_ru ?? '').trim();
  if (!name) {
    return {
      ok: false,
      error: 'validation',
      message: 'Название услуги обязательно',
      status: 400,
    };
  }

  const duration = Number(body.duration_min);
  if (!Number.isInteger(duration) || duration < 1) {
    return {
      ok: false,
      error: 'validation',
      message: 'Длительность должна быть больше 0',
      status: 400,
    };
  }

  const price_from = Number(body.price_from);
  const price_to = Number(body.price_to);
  if (!Number.isFinite(price_from) || !Number.isFinite(price_to) || price_from < 0 || price_to < 0) {
    return {
      ok: false,
      error: 'validation',
      message: 'Цена не может быть отрицательной',
      status: 400,
    };
  }
  // The database requires price_to >= price_from (services_price_range_check).
  if (price_to < price_from) {
    return {
      ok: false,
      error: 'validation',
      message: 'Максимальная цена не может быть меньше минимальной',
      status: 400,
    };
  }

  if (body.audience !== undefined && !isBusinessAudience(body.audience)) {
    return { ok: false, error: INVALID_AUDIENCE_CODE, message: INVALID_AUDIENCE_MESSAGE, status: 400 };
  }
  const audience: BusinessAudience = body.audience ?? 'all';

  const specialtyField = parseSpecialtyField(body.specialty);
  if (!specialtyField.ok) {
    return { ok: false, error: INVALID_SPECIALTY_CODE, message: INVALID_SPECIALTY_MESSAGE, status: 400 };
  }
  let specialty_id: string | null = null;
  if (specialtyField.specialty) {
    const lookup = await specialtyIdBySlug(admin, specialtyField.specialty);
    if (!lookup.ok) {
      return {
        ok: false,
        error: 'validation',
        message: reportDatabaseError('ServiceCreate', lookup.error, DATABASE_FAILURE_MESSAGES.load),
        status: 400,
      };
    }
    if (!lookup.id) return { ok: false, error: INVALID_SPECIALTY_CODE, message: INVALID_SPECIALTY_MESSAGE, status: 400 };
    specialty_id = lookup.id;
  }

  const staffIds = body.staff_ids ?? [];
  if (!Array.isArray(staffIds) || staffIds.length > MAX_MASTERS || !staffIds.every((id) => typeof id === 'string' && isUuid(id))) {
    return { ok: false, error: 'validation', message: serverCommonRu['server.common.validationError'], status: 400 };
  }

  let branchIds = Array.isArray(body.branch_ids) ? body.branch_ids.filter(Boolean) : [];
  if (!branchIds.length && body.branch_id) {
    branchIds = [body.branch_id];
  }
  branchIds = Array.from(new Set(branchIds));

  if (branchIds.length === 0) {
    return {
      ok: false,
      error: 'validation',
      message: 'Необходимо указать хотя бы один филиал',
      status: 400,
    };
  }

  if (branchIds.length > 100) {
    return {
      ok: false,
      error: 'validation',
      message: 'Слишком много филиалов (максимум 100)',
      status: 400,
    };
  }

  const { data: brRows, error: brErr } = await admin
    .from('branches')
    .select('id')
    .eq('biz_id', bizId)
    .in('id', branchIds);

  if (brErr) {
    return {
      ok: false,
      error: 'validation',
      message: reportDatabaseError('ServiceCreate', brErr, DATABASE_FAILURE_MESSAGES.load),
      status: 400,
    };
  }

  const found = new Set((brRows ?? []).map((r) => String(r.id)));
  const missing = branchIds.filter((id) => !found.has(String(id)));
  if (missing.length) {
    return {
      ok: false,
      error: 'validation',
      message: 'Некоторые филиалы не принадлежат этому бизнесу',
      details: { missing },
      status: 400,
    };
  }

  const active = body.active ?? true;
  const name_ky = body.name_ky?.trim() || null;
  const name_en = body.name_en?.trim() || null;
  const rows = branchIds.map((branch_id) => ({
    biz_id: bizId,
    branch_id,
    name_ru: name,
    name_ky,
    name_en,
    duration_min: duration,
    price_from,
    price_to,
    active,
    audience,
    specialty_id,
  }));

  const { data: inserted, error: insErr } = await admin
    .from('services')
    .insert(rows)
    .select('id, branch_id');

  if (insErr) {
    return {
      ok: false,
      error: 'validation',
      message: reportDatabaseError('ServiceCreate', insErr, 'Не удалось сохранить услугу. Изменения не сохранены.'),
      status: 400,
    };
  }

  return {
    ok: true,
    data: {
      count: inserted?.length ?? 0,
      ids: (inserted ?? []).map((r) => r.id),
      masters_linked: staffIds.length > 0 ? await linkMasters(admin, bizId, inserted ?? [], staffIds) : 0,
    },
  };
}

/** A master does the copy of the branch they work in, as PUT …/masters requires; the ids of other businesses and of dismissed masters are skipped. */
async function linkMasters(
  admin: ServiceCreateAdminLike,
  bizId: string,
  copies: Array<{ id: string; branch_id: string }>,
  staffIds: string[],
): Promise<number | null> {
  const { data, error } = await admin.from('staff').select('id, branch_id').eq('biz_id', bizId).eq('is_active', true).in('id', staffIds);
  if (error) {
    logError('ServiceCreate', 'Failed to read the masters of a new service', { bizId, error });
    return null;
  }
  const rows = (data ?? []).flatMap((master) => copies.filter((copy) => copy.branch_id === master.branch_id)
    .map((copy) => ({ service_id: copy.id, staff_id: master.id, is_active: true })));
  if (rows.length === 0) return 0;
  const { error: writeError } = await admin.from('service_staff').upsert(rows, { onConflict: 'service_id,staff_id' });
  if (writeError) {
    logError('ServiceCreate', 'Failed to save the masters of a new service', { bizId, error: writeError });
    return null;
  }
  return rows.length;
}
