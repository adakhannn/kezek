import type { ClientAudience } from '@shared-client/audience';
import type { SpecialtySlug } from '@shared-client/rankings';

import { logError } from '@/lib/log';
import type { DbRpcClient } from '@/lib/supabaseTypes';

/**
 * The public catalog lists only businesses a client can really book (salon onboarding, package 3).
 * The rule is one SQL predicate, public.business_is_bookable (migration
 * 20261130090000_public_bookable_businesses): an active branch with hours and an active service
 * performed by an active master with a schedule, or upcoming bookings. Every catalog list (home,
 * search, map, nearby, GET /api/mobile/businesses) narrows its query to these ids on the server;
 * the business page asks the same function for one business. A place that opens only by its link
 * (businesses.in_catalog, 20261231840000) can be booked and is in no list.
 *
 * With a client side (docs/AUDIENCE_SPLIT.md) the list is narrowed in SQL to businesses with an active
 * service for that side or for everyone (public_bookable_business_ids_for, 20261209090000).
 */

export type BookableIdsResult = { ok: true; ids: string[] } | { ok: false; error: unknown };

/** One business of a catalog page (public_catalog_businesses). */
export type CatalogBusinessRow = {
    id: string;
    slug: string;
    name: string;
    address: string | null;
    phones: string[] | null;
    categories: string[] | null;
    review_avg: number | string | null;
    review_count: number | null;
    logo_url: string | null;
    cover_url: string | null;
    audience: string | null;
};

export type CatalogPageQuery = {
    audience: ClientAudience | null;
    q?: string;
    cat?: string;
    specialty?: SpecialtySlug | null;
    /** rating: rating, then review count, then name (website home); name: by name (app catalog). */
    order: 'rating' | 'name';
    limit: number;
    offset: number;
};

export type CatalogPageResult = { ok: true; total: number; rows: CatalogBusinessRow[] } | { ok: false; error: unknown };

/**
 * One page of the public catalog in one database call (audit A8): bookable for the side, approved, search,
 * category and specialty are filtered in SQL (public_catalog_businesses, 20261231500000), so no list of ids
 * travels in a request URL however many businesses there are.
 */
export async function loadCatalogPage(supabase: DbRpcClient, query: CatalogPageQuery): Promise<CatalogPageResult> {
    const args: Record<string, string | number> = { p_order: query.order, p_limit: query.limit, p_offset: query.offset };
    if (query.audience) args.p_audience = query.audience;
    if (query.q) args.p_q = query.q;
    if (query.cat) args.p_cat = query.cat;
    if (query.specialty) args.p_specialty = query.specialty;
    const { data, error } = await supabase.rpc('public_catalog_businesses', args);
    if (error) {
        logError('PublicCatalog', 'Failed to read a catalog page', error);
        return { ok: false, error };
    }
    const answer = (data ?? {}) as { total?: number; rows?: CatalogBusinessRow[] };
    return { ok: true, total: Number(answer.total ?? 0), rows: Array.isArray(answer.rows) ? answer.rows : [] };
}

export async function loadBookableBusinessIds(
    supabase: DbRpcClient,
    audience: ClientAudience | null = null,
): Promise<BookableIdsResult> {
    const { data, error } = audience
        ? await supabase.rpc('public_bookable_business_ids_for', { p_audience: audience })
        : await supabase.rpc('public_bookable_business_ids');
    if (error) {
        logError('PublicCatalog', 'Failed to read bookable businesses', error);
        return { ok: false, error };
    }
    return { ok: true, ids: Array.isArray(data) ? data.map(String) : [] };
}

/** Which of these businesses can be booked now: each is asked by itself, so a place out of the catalogue answers for its own clients. */
export async function loadBookableAmong(supabase: DbRpcClient, bizIds: string[]): Promise<BookableIdsResult> {
    const answers = await Promise.all(bizIds.map((bizId) => supabase.rpc('business_is_bookable', { p_biz_id: bizId })));
    const failed = answers.find((answer) => answer.error);
    if (failed) {
        logError('PublicCatalog', 'Failed to check which businesses are bookable', failed.error);
        return { ok: false, error: failed.error };
    }
    return { ok: true, ids: bizIds.filter((_, index) => answers[index].data === true) };
}

/**
 * Whether a client can book this business now. A failed read answers `true`: the page then shows
 * what it read instead of telling real clients that a working salon is not ready.
 */
export async function isBusinessBookable(supabase: DbRpcClient, bizId: string): Promise<boolean> {
    const { data, error } = await supabase.rpc('business_is_bookable', { p_biz_id: bizId });
    if (error) {
        logError('PublicCatalog', 'Failed to check whether a business is bookable', { bizId, error });
        return true;
    }
    return data === true;
}
