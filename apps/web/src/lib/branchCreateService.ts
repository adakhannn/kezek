import { cityFromCoordinates, isRankingCity } from '@shared-client/rankings';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import { type PublicContactFields, validatePublicContacts } from '@/lib/businessContacts';
import { sanitizeDirectoryLinks, validateDirectoryLinks } from '@/lib/directoryLinks';
import type { DbTableClient } from '@/lib/supabaseTypes';
import { coordsToEWKT, validateLatLon } from '@/lib/validation';

export type BranchCreateBody = PublicContactFields & {
  name: string;
  address?: string | null;
  is_active?: boolean;
  lat?: number | null;
  lon?: number | null;
  directory_links?: Record<string, string | null>;
  inherit_business_contacts?: boolean;
  /** City for the masters ranking (docs/RATINGS_V2.md §3); omitted = from the coordinates. */
  city?: string | null;
};

export type BranchCreateAdminLike = DbTableClient;

export type BranchCreateResult =
  | { ok: true; data: { id: string | null | undefined } }
  | {
      ok: false;
      error: 'validation' | 'conflict';
      message: string;
      status: number;
    };

export function branchCreateError(error: { message: string }) {
  const match = error.message.match(/BRANCH_LIMIT_REACHED:(\d+):(\d+)/);
  if (match) {
    return {
      error: 'conflict' as const,
      message: serverStaffRu['server.staff.branchLimitReached'].replace('{count}', match[1]).replace('{limit}', match[2]),
      status: 409,
    };
  }
  return { error: 'validation' as const, message: reportDatabaseError('BranchCreate', error, DATABASE_FAILURE_MESSAGES.save), status: 400 };
}

export async function createBranch(params: {
  admin: BranchCreateAdminLike;
  bizId: string;
  body: BranchCreateBody;
}): Promise<BranchCreateResult> {
  const { admin, bizId, body } = params;

  if (!body.name?.trim()) {
    return {
      ok: false,
      error: 'validation',
      message: 'Название филиала обязательно',
      status: 400,
    };
  }

  if (body.city !== undefined && body.city !== null && !isRankingCity(body.city)) {
    return { ok: false, error: 'validation', message: serverCommonRu['server.common.branchCityInvalid'], status: 400 };
  }
  let city = body.city === undefined ? null : body.city;
  let coordsWkt: string | null = null;
  if (body.lat != null && body.lon != null) {
    const v = validateLatLon(body.lat, body.lon);
    if (!v.ok) {
      return {
        ok: false,
        error: 'validation',
        message: 'Некорректные координаты',
        status: 400,
      };
    }

    coordsWkt = coordsToEWKT(v.lat, v.lon);
    if (body.city === undefined) city = cityFromCoordinates(v.lat, v.lon);
  }

  const explicitLinks = validateDirectoryLinks(body.directory_links);
  if (!explicitLinks.ok) {
    return {
      ok: false,
      error: 'validation',
      message: explicitLinks.message,
      status: 400,
    };
  }
  const directoryLinks = await resolveInitialDirectoryLinks(admin, bizId, explicitLinks.value);
  const contacts = validatePublicContacts(body);
  if (!contacts.ok) {
    return {
      ok: false,
      error: 'validation',
      message: contacts.message,
      status: 400,
    };
  }

  const { data, error } = await admin
    .from('branches')
    .insert({
      biz_id: bizId,
      name: body.name.trim(),
      address: body.address ?? null,
      is_active: body.is_active ?? true,
      coords: coordsWkt,
      directory_links: directoryLinks,
      ...contacts.value,
      inherit_business_contacts: body.inherit_business_contacts !== false,
      city,
    })
    .select('id')
    .single();

  if (error) {
    return { ok: false, ...branchCreateError(error) };
  }

  return {
    ok: true,
    data: { id: data?.id },
  };
}

function hasDirectoryLinks(input: Record<string, string | null>) {
  return Object.values(input).some(Boolean);
}

export async function resolveInitialDirectoryLinks(
  admin: BranchCreateAdminLike,
  bizId: string,
  explicitLinks: Record<string, string | null>,
) {
  if (hasDirectoryLinks(explicitLinks)) return explicitLinks;

  const { data: existingBranch, error: branchError } = await admin
    .from('branches')
    .select('id')
    .eq('biz_id', bizId)
    .limit(1)
    .maybeSingle();
  if (branchError || existingBranch) return explicitLinks;

  const { data: application, error: applicationError } = await admin
    .from('business_registration_applications')
    .select('directory_links,created_at')
    .eq('created_business_id', bizId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (applicationError || !application?.directory_links || typeof application.directory_links !== 'object') {
    return explicitLinks;
  }

  // Заявку заполняет сам бизнес; на публичный филиал переносим только ссылки на домены сервисов.
  return sanitizeDirectoryLinks(application.directory_links);
}
