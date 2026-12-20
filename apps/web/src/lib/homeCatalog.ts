import type { ClientAudience } from '@shared-client/audience';
import type { SpecialtySlug } from '@shared-client/rankings';
import { unstable_cache } from 'next/cache';

import { HOME_TILE_SLUGS, type HomeSalon } from '@/app/_components/home/homeModel';
import { logWarn } from '@/lib/log';
import { publicBusinessSearchFilter } from '@/lib/publicBusinessSearchFilter';
import { loadBookableBusinessIds } from '@/lib/publicCatalog';
import { specialtiesAmong, specialtyBusinessIds } from '@/lib/publicSpecialties';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';

/**
 * The home catalog (audit A1): public data only, read with the anonymous client (no cookies), so one answer
 * serves every visitor with the same side, search, category, specialty and page, and is kept for
 * HOME_CATALOG_TTL_S seconds. Who is looking (the side from the cookie or profile, the language) is read by the
 * page before the call and passed in. A failed read throws and is not cached.
 */
export const HOME_CATALOG_TTL_S = 120;
/**
 * One catalogue page = one availability request (package S answers up to 20 salons), so sections are
 * sorted within these 20 (plan, W2 risk: revisit past ~40 bookable salons).
 */
export const HOME_PAGE_SIZE = 20;

export type HomeCatalogQuery = { audience: ClientAudience | null; q: string; cat: string; specialty: SpecialtySlug | null; page: number };
export type HomeCatalog = { salons: HomeSalon[]; pages: number };

type BusinessRow = {
    id: string; slug: string; name: string; address: string | null;
    review_avg: number | null; review_count: number | null; logo_url?: string | null; cover_url?: string | null;
};
type BranchRow = { id: string; biz_id: string; name: string | null; address: string | null };

async function bookableIds(audience: ClientAudience | null): Promise<string[]> {
    const bookable = await loadBookableBusinessIds(createSupabaseAnonClient(), audience);
    if (!bookable.ok) throw bookable.error;
    return bookable.ids;
}

export async function readHomeCatalog(query: HomeCatalogQuery): Promise<HomeCatalog> {
    const supabase = createSupabaseAnonClient();
    let catalogIds = await bookableIds(query.audience);
    if (query.specialty) {
        const narrowed = await specialtyBusinessIds(supabase, catalogIds, query.specialty, query.audience);
        if (!narrowed.ok) throw narrowed.error;
        catalogIds = narrowed.ids;
    }

    let request = supabase
        .from('businesses')
        .select('id,slug,name,address,review_avg,review_count,logo_url,cover_url', { count: 'exact' })
        .eq('is_approved', true)
        .in('id', catalogIds);
    if (query.q) request = request.or(publicBusinessSearchFilter(query.q));
    if (query.cat) request = request.contains('categories', [query.cat]);
    const from = (query.page - 1) * HOME_PAGE_SIZE;
    const { data: businesses, count, error } = await request
        .range(from, from + HOME_PAGE_SIZE - 1)
        .order('review_avg', { ascending: false, nullsFirst: false })
        .order('review_count', { ascending: false })
        .order('name', { ascending: true });
    if (error) throw error;

    const rows = (businesses as BusinessRow[] | null) ?? [];
    const branchesByBiz = new Map<string, BranchRow[]>();
    if (rows.length > 0) {
        const { data: branches, error: branchesError } = await supabase
            .from('branches')
            .select('id, biz_id, name, address')
            .in('biz_id', rows.map((row) => row.id))
            .eq('is_active', true)
            .order('name', { ascending: true });
        if (branchesError) throw branchesError;
        for (const branch of (branches ?? []) as BranchRow[]) {
            branchesByBiz.set(branch.biz_id, [...(branchesByBiz.get(branch.biz_id) ?? []), branch]);
        }
    }

    return {
        pages: Math.max(1, Math.ceil((count ?? 0) / HOME_PAGE_SIZE)),
        salons: rows.map((row) => ({
            id: row.id,
            slug: row.slug,
            name: row.name,
            address: row.address,
            review_avg: row.review_avg,
            review_count: row.review_count ?? 0,
            logo_url: row.logo_url ?? null,
            cover_url: row.cover_url ?? null,
            branches: (branchesByBiz.get(row.id) ?? []).map((branch) => ({ id: branch.id, name: branch.name, address: branch.address })),
        })),
    };
}

/** Tiles: specialties with a bookable business for this side. A failed read throws (the page shows no tiles). */
export async function readHomeTiles(audience: ClientAudience | null): Promise<SpecialtySlug[]> {
    const result = await specialtiesAmong(createSupabaseAnonClient(), await bookableIds(audience), audience);
    if (!result.ok) throw result.error;
    const available = new Set(result.data.map((item) => item.slug));
    return HOME_TILE_SLUGS.filter((slug) => available.has(slug));
}

export const loadHomeCatalog = unstable_cache(readHomeCatalog, ['home-catalog-v1'], { revalidate: HOME_CATALOG_TTL_S, tags: ['home-catalog'] });
const cachedTiles = unstable_cache(readHomeTiles, ['home-tiles-v1'], { revalidate: HOME_CATALOG_TTL_S, tags: ['home-catalog'] });

/** The tiles are a filter, not content (direction §3.1): a failed read hides them only. */
export async function loadHomeTiles(audience: ClientAudience | null): Promise<SpecialtySlug[]> {
    try {
        return await cachedTiles(audience);
    } catch (error) {
        logWarn('Home', 'Specialty tiles are unavailable', error);
        return [];
    }
}
