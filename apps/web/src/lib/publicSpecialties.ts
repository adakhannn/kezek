import type { ClientAudience } from '@shared-client/audience';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import type { DbRpcClient } from '@/lib/supabaseTypes';

/**
 * Specialty tiles and the catalogue `specialty` filter (client direction C, package S5). A business
 * counts for a specialty when it is bookable (public_bookable_business_ids) and has an active service of
 * that specialty (services.specialty_id → specialties.slug) at an active branch whose effective audience
 * (the salon's unless it is `all`, then the service's) is the requested side or `all`. Both are SQL since
 * audit A8 (20261231500000): public_specialty_counts for the tiles, public_catalog_businesses for the filter
 * (lib/publicCatalog loadCatalogPage).
 */

export const PUBLIC_SPECIALTIES_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=600';

const LOAD_FAILED = serverBookingRu['server.booking.availabilityLoadFailed'];

export type PublicSpecialty = { slug: string; salonCount: number };

/** Specialties (not `other`) with at least one bookable salon for the side, by sort, in one call. */
export async function loadSpecialtyCounts(
    supabase: DbRpcClient,
    audience: ClientAudience | null,
): Promise<{ ok: true; data: PublicSpecialty[] } | { ok: false; error: unknown; message: string }> {
    const { data, error } = audience
        ? await supabase.rpc('public_specialty_counts', { p_audience: audience })
        : await supabase.rpc('public_specialty_counts');
    if (error) return { ok: false, error, message: LOAD_FAILED };
    const rows = (data ?? []) as Array<{ slug: string; salon_count: number | string }>;
    return { ok: true, data: rows.map((row) => ({ slug: String(row.slug), salonCount: Number(row.salon_count) })) };
}

/** GET /api/public/specialties: specialties (not `other`) with at least one bookable salon, by sort. */
export async function listPublicSpecialties({
    supabase,
    audience,
}: {
    supabase: DbRpcClient;
    audience: ClientAudience | null;
}): Promise<{ ok: true; data: PublicSpecialty[] } | { ok: false; error: unknown; message: string }> {
    return loadSpecialtyCounts(supabase, audience);
}
