import { isSpecialtySlug, type SpecialtySlug } from '@shared-client/rankings';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import type { DbTableClient } from '@/lib/supabaseTypes';

/** The error code of a wrong `specialty` value (docs/RATINGS_V2.md §3). */
export const INVALID_SPECIALTY_CODE = 'invalid_specialty';

/** Its message; withErrorHandler answers it in the request's language. */
export const INVALID_SPECIALTY_MESSAGE = serverCommonRu['server.common.specialtyInvalid'];

/**
 * A `specialty` field of a service write: undefined = not sent (keep), null = none, else a known slug.
 * Anything else is invalid.
 */
export function parseSpecialtyField(value: unknown): { ok: true; specialty: SpecialtySlug | null | undefined } | { ok: false } {
    if (value === undefined) return { ok: true, specialty: undefined };
    if (value === null || value === '') return { ok: true, specialty: null };
    return isSpecialtySlug(value) ? { ok: true, specialty: value } : { ok: false };
}

/** The slug of an embedded `specialty:specialties(slug)` row, or null. */
export function specialtySlugOf(row: { specialty?: { slug?: string | null } | null } | null | undefined): SpecialtySlug | null {
    const slug = row?.specialty?.slug;
    return isSpecialtySlug(slug) ? slug : null;
}

/** specialties.id of a slug (service writes); null when the catalog has no such row. */
export async function specialtyIdBySlug(admin: DbTableClient, slug: SpecialtySlug): Promise<{ ok: true; id: string | null } | { ok: false; error: unknown }> {
    const { data, error } = await admin.from('specialties').select('id').eq('slug', slug).maybeSingle();
    if (error) return { ok: false, error };
    return { ok: true, id: data?.id ?? null };
}
