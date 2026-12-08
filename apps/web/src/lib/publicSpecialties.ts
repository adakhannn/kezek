import type { ClientAudience } from '@shared-client/audience';
import type { SpecialtySlug } from '@shared-client/rankings';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { loadBookableBusinessIds } from '@/lib/publicCatalog';
import type { DbQueryClient, DbTableClient } from '@/lib/supabaseTypes';

/**
 * Specialty tiles and the catalogue `specialty` filter (client direction C, package S5). A business
 * counts for a specialty when it is bookable (public_bookable_business_ids) and has an active service of
 * that specialty (services.specialty_id → specialties.slug) at an active branch whose effective audience
 * (the salon's unless it is `all`, then the service's) is the requested side or `all`. Plain table reads
 * with the caller's client (the anonymous client in the routes); no new SQL, so this works on every
 * deployed schema.
 */

export const PUBLIC_SPECIALTIES_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=600';

const PAGE = 1000;
const LOAD_FAILED = serverBookingRu['server.booking.availabilityLoadFailed'];

type SpecialtyServiceRow = {
    biz_id: string;
    audience: string | null;
    specialty: { slug: string; sort: number | null } | null;
    business: { audience: string | null } | null;
};

function audienceMatches(row: SpecialtyServiceRow, audience: ClientAudience | null): boolean {
    if (!audience) return true;
    const salon = row.business?.audience ?? 'all';
    const effective = salon === 'all' ? row.audience ?? 'all' : salon;
    return effective === audience || effective === 'all';
}

/** Active services with a specialty of the given businesses (optionally one specialty), all pages. */
async function loadSpecialtyServices(
    supabase: DbTableClient,
    bizIds: string[],
    slug: SpecialtySlug | null,
): Promise<{ ok: true; rows: SpecialtyServiceRow[] } | { ok: false; error: unknown }> {
    const rows: SpecialtyServiceRow[] = [];
    for (let from = 0; ; from += PAGE) {
        let query = supabase
            .from('services')
            .select('biz_id, audience, specialty:specialties!inner(slug, sort), business:businesses!inner(audience), branch:branches!inner(is_active)')
            .eq('active', true)
            .eq('branch.is_active', true)
            .in('biz_id', bizIds);
        if (slug) query = query.eq('specialty.slug', slug);
        const { data, error } = await query.order('id', { ascending: true }).range(from, from + PAGE - 1);
        if (error) return { ok: false, error };
        const page = (data ?? []) as unknown as SpecialtyServiceRow[];
        rows.push(...page);
        if (page.length < PAGE) return { ok: true, rows };
    }
}

/**
 * The ids among `bizIds` with an active service of `slug` for `audience`; the catalogue narrows its
 * bookable list with it.
 */
export async function specialtyBusinessIds(
    supabase: DbTableClient,
    bizIds: string[],
    slug: SpecialtySlug,
    audience: ClientAudience | null,
): Promise<{ ok: true; ids: string[] } | { ok: false; error: unknown }> {
    if (!bizIds.length) return { ok: true, ids: [] };
    const result = await loadSpecialtyServices(supabase, bizIds, slug);
    if (!result.ok) return result;
    const matching = new Set(result.rows.filter((row) => audienceMatches(row, audience)).map((row) => String(row.biz_id)));
    return { ok: true, ids: bizIds.filter((id) => matching.has(id)) };
}

export type PublicSpecialty = { slug: string; salonCount: number };

/** GET /api/public/specialties: specialties (not `other`) with at least one bookable salon, by sort. */
export async function listPublicSpecialties({
    supabase,
    audience,
}: {
    supabase: DbQueryClient;
    audience: ClientAudience | null;
}): Promise<{ ok: true; data: PublicSpecialty[] } | { ok: false; error: unknown; message: string }> {
    const bookable = await loadBookableBusinessIds(supabase, audience);
    if (!bookable.ok) return { ok: false, error: bookable.error, message: LOAD_FAILED };
    return specialtiesAmong(supabase, bookable.ids, audience);
}

/**
 * The specialties of `bizIds` (already the bookable ids for `audience`), as listPublicSpecialties
 * answers them. The website home calls it with the bookable list it has already loaded.
 */
export async function specialtiesAmong(
    supabase: DbTableClient,
    bizIds: string[],
    audience: ClientAudience | null,
): Promise<{ ok: true; data: PublicSpecialty[] } | { ok: false; error: unknown; message: string }> {
    if (!bizIds.length) return { ok: true, data: [] };
    const result = await loadSpecialtyServices(supabase, bizIds, null);
    if (!result.ok) return { ok: false, error: result.error, message: LOAD_FAILED };

    const bySlug = new Map<string, { sort: number; salons: Set<string> }>();
    for (const row of result.rows) {
        const slug = row.specialty?.slug;
        if (!slug || slug === 'other' || !audienceMatches(row, audience)) continue;
        const entry = bySlug.get(slug) ?? { sort: Number(row.specialty?.sort ?? 0), salons: new Set<string>() };
        entry.salons.add(String(row.biz_id));
        bySlug.set(slug, entry);
    }
    const data = [...bySlug.entries()]
        .sort((a, b) => a[1].sort - b[1].sort || a[0].localeCompare(b[0]))
        .map(([slug, entry]) => ({ slug, salonCount: entry.salons.size }));
    return { ok: true, data };
}
