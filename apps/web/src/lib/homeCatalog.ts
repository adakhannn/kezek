import type { ClientAudience } from '@shared-client/audience';
import type { SpecialtySlug } from '@shared-client/rankings';

import { HOME_TILE_SLUGS, type HomeSalon } from '@/app/_components/home/homeModel';
import { keepAnswer } from '@/lib/keepAnswer';
import { logWarn } from '@/lib/log';
import { loadCatalogPage } from '@/lib/publicCatalog';
import { loadSpecialtyCounts } from '@/lib/publicSpecialties';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';

/**
 * The home catalog (audit A1): public data only, read with the anonymous client (no cookies), so one answer
 * serves every visitor with the same side, search, category, specialty and page, and is kept for
 * HOME_CATALOG_TTL_S seconds and not shown after that (lib/keepAnswer). Who is looking (the side from the cookie
 * or profile, the language) is read by the page before the call and passed in. A failed read throws and is not kept.
 */
export const HOME_CATALOG_TTL_S = 120;
/**
 * One catalogue page = one availability request (package S answers up to 20 salons), so sections are
 * sorted within these 20 (plan, W2 risk: revisit past ~40 bookable salons).
 */
export const HOME_PAGE_SIZE = 20;

export type HomeCatalogQuery = { audience: ClientAudience | null; q: string; cat: string; specialty: SpecialtySlug | null; page: number };
export type HomeCatalog = { salons: HomeSalon[]; pages: number };

type BranchRow = { id: string; biz_id: string; name: string | null; address: string | null };

export async function readHomeCatalog(query: HomeCatalogQuery): Promise<HomeCatalog> {
    const supabase = createSupabaseAnonClient();
    const page = await loadCatalogPage(supabase, {
        audience: query.audience,
        q: query.q,
        cat: query.cat,
        specialty: query.specialty,
        order: 'rating',
        limit: HOME_PAGE_SIZE,
        offset: (query.page - 1) * HOME_PAGE_SIZE,
    });
    if (!page.ok) throw page.error;

    const rows = page.rows;
    const branchesByBiz = new Map<string, BranchRow[]>();
    if (rows.length > 0) {
        // At most HOME_PAGE_SIZE ids: the page's own businesses.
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
        pages: Math.max(1, Math.ceil(page.total / HOME_PAGE_SIZE)),
        salons: rows.map((row) => ({
            id: row.id,
            slug: row.slug,
            name: row.name,
            address: row.address,
            review_avg: row.review_avg === null || row.review_avg === undefined ? null : Number(row.review_avg),
            review_count: row.review_count ?? 0,
            logo_url: row.logo_url ?? null,
            cover_url: row.cover_url ?? null,
            branches: (branchesByBiz.get(row.id) ?? []).map((branch) => ({ id: branch.id, name: branch.name, address: branch.address })),
        })),
    };
}

/** Tiles: specialties with a bookable business for this side. A failed read throws (the page shows no tiles). */
export async function readHomeTiles(audience: ClientAudience | null): Promise<SpecialtySlug[]> {
    const result = await loadSpecialtyCounts(createSupabaseAnonClient(), audience);
    if (!result.ok) throw result.error;
    const available = new Set(result.data.map((item) => item.slug));
    return HOME_TILE_SLUGS.filter((slug) => available.has(slug));
}

export const loadHomeCatalog = keepAnswer(readHomeCatalog, { name: 'home-catalog-v2', seconds: HOME_CATALOG_TTL_S, tag: 'home-catalog' });
const cachedTiles = keepAnswer(readHomeTiles, { name: 'home-tiles-v2', seconds: HOME_CATALOG_TTL_S, tag: 'home-catalog' });

/** The tiles are a filter, not content (direction §3.1): a failed read hides them only. */
export async function loadHomeTiles(audience: ClientAudience | null): Promise<SpecialtySlug[]> {
    try {
        return await cachedTiles(audience);
    } catch (error) {
        logWarn('Home', 'Specialty tiles are unavailable', error);
        return [];
    }
}
