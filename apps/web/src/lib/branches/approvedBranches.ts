/**
 * Public branch discovery (map and nearby). Branches are read together with
 * their approved business in one query, so business filters, coordinates and
 * the optional bounding box all apply in SQL before any row limit. The old
 * two-step read (500 businesses, then a capped branch list in arbitrary order)
 * silently dropped matching branches once the catalogue grew.
 */

import type { ClientAudience } from '@shared-client/audience';

import { logWarn } from '@/lib/log';
import type { DbQueryClient } from '@/lib/supabaseTypes';

// `businesses` alone is ambiguous from branches (business_hourly_load is a
// second path), so the owning foreign key is named explicitly.
const SELECT = 'id,name,address,biz_id,lat,lon,businesses!branches_biz_id_fkey!inner(id,name,slug,categories,cover_url,logo_url,review_avg,review_count)';

/** Requested page size. The server may cap it lower (max_rows), so paging stops only on an empty page. */
const PAGE_SIZE = 1000;
export const MAX_BRANCH_ROWS = 10_000;

export type ApprovedBusiness = {
    id: string | number;
    name: string | null;
    slug: string | null;
    categories: string[] | null;
    /** Salon cover photo (20261221090000_business_cover); absent on an older database. */
    cover_url?: string | null;
    logo_url?: string | null;
    /** Public rating (docs/RATINGS_V2.md §1): NULL while there are fewer than three reviews. */
    review_avg?: number | string | null;
    review_count?: number | null;
};

/** The salon fields every map/nearby item carries (cover → logo → monogram on the card, «★ 4.8» or «Новый салон»). */
export type BranchBusinessCard = {
    businessCoverUrl: string | null;
    businessLogoUrl: string | null;
    /** `businesses.review_avg` as a number; null = no public rating yet (clients apply publicReviewRating). */
    reviewAvg: number | null;
    reviewCount: number;
};

export function businessCardFields(business: ApprovedBusiness | null): BranchBusinessCard {
    const avg = typeof business?.review_avg === 'string' ? Number(business.review_avg) : business?.review_avg ?? null;
    const count = Number(business?.review_count ?? 0);
    return {
        businessCoverUrl: business?.cover_url ?? null,
        businessLogoUrl: business?.logo_url ?? null,
        reviewAvg: typeof avg === 'number' && Number.isFinite(avg) ? avg : null,
        reviewCount: Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0,
    };
}

export type ApprovedBranchRow = {
    id: string | number;
    name: string | null;
    address: string | null;
    biz_id: string | number;
    lat: number | string | null;
    lon: number | string | null;
    businesses: ApprovedBusiness | ApprovedBusiness[] | null;
};

export type GeoBounds = { minLat: number; maxLat: number; minLon?: number; maxLon?: number };

export type ApprovedBranchFilters = {
    categoryId?: string;
    cityId?: string;
    bounds?: GeoBounds;
    /** The client's side (docs/AUDIENCE_SPLIT.md): only businesses with a service for it; null = all. */
    audience?: ClientAudience | null;
};

export type BranchDiscoveryClient = DbQueryClient;

export type ApprovedBranchesResult =
    | { ok: true; rows: ApprovedBranchRow[]; truncated: boolean }
    | { ok: false; message: string };

export function businessOf(row: ApprovedBranchRow): ApprovedBusiness | null {
    const value = row.businesses;
    return Array.isArray(value) ? (value[0] ?? null) : value;
}

export function coordinate(value: number | string | null): number {
    return typeof value === 'number' ? value : Number(value ?? 0);
}

const KM_PER_DEGREE = 111.32;

/**
 * Conservative latitude/longitude window around a point. The longitude window
 * uses the latitude farthest from the equator, so it never cuts the circle; it
 * is omitted near the poles or across the antimeridian, where it is not one interval.
 */
export function boundingBox(lat: number, lon: number, radiusKm: number): GeoBounds {
    const dLat = radiusKm / KM_PER_DEGREE;
    const minLat = Math.max(-90, lat - dLat);
    const maxLat = Math.min(90, lat + dLat);
    const extremeLat = Math.max(Math.abs(minLat), Math.abs(maxLat));
    const cos = Math.cos((extremeLat * Math.PI) / 180);
    if (cos < 0.01) return { minLat, maxLat };
    const dLon = radiusKm / (KM_PER_DEGREE * cos);
    if (lon - dLon < -180 || lon + dLon > 180) return { minLat, maxLat };
    return { minLat, maxLat, minLon: lon - dLon, maxLon: lon + dLon };
}

export async function loadApprovedBranches(
    supabase: BranchDiscoveryClient,
    filters: ApprovedBranchFilters,
): Promise<ApprovedBranchesResult> {
    const cityId = filters.cityId?.trim();
    const categoryId = filters.categoryId?.trim();
    const rows: ApprovedBranchRow[] = [];
    const args: { p_audience?: string; p_cat?: string; p_city?: string } = {};
    if (filters.audience) args.p_audience = filters.audience;
    if (categoryId) args.p_cat = categoryId;
    if (cityId) args.p_city = cityId;
    while (rows.length < MAX_BRANCH_ROWS) {
        // Active branches with coordinates of businesses a client can really book (package 3). The rule is in
        // SQL (public_catalog_branches, 20261231550000), so no list of ids travels in the URL (audit A8).
        let query = supabase.rpc('public_catalog_branches', args).select(SELECT);
        const { bounds } = filters;
        if (bounds) {
            query = query.gte('lat', bounds.minLat).lte('lat', bounds.maxLat);
            if (bounds.minLon !== undefined && bounds.maxLon !== undefined) {
                query = query.gte('lon', bounds.minLon).lte('lon', bounds.maxLon);
            }
        }
        const { data, error } = await query.order('id').range(rows.length, rows.length + PAGE_SIZE - 1);
        if (error) return { ok: false, message: error.message };
        const page = (data ?? []) as ApprovedBranchRow[];
        if (!page.length) return { ok: true, rows, truncated: false };
        rows.push(...page);
    }

    logWarn('BranchDiscovery', 'Branch discovery hit the row cap; results are incomplete', {
        cap: MAX_BRANCH_ROWS, cityId: cityId ?? null, categoryId: categoryId ?? null, bounded: !!filters.bounds,
    });
    return { ok: true, rows: rows.slice(0, MAX_BRANCH_ROWS), truncated: true };
}
