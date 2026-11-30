import { logError } from '@/lib/log';
import type { DbRpcClient } from '@/lib/supabaseTypes';

/**
 * The public catalog lists only businesses a client can really book (salon onboarding, package 3).
 * The rule is one SQL predicate, public.business_is_bookable (migration
 * 20261130090000_public_bookable_businesses): an active branch with hours and an active service
 * performed by an active master with a schedule, or upcoming bookings. Every catalog list (home,
 * search, map, nearby, GET /api/mobile/businesses) narrows its query to these ids on the server;
 * the business page asks the same function for one business.
 */

export type BookableIdsResult = { ok: true; ids: string[] } | { ok: false; error: unknown };

export async function loadBookableBusinessIds(supabase: DbRpcClient): Promise<BookableIdsResult> {
    const { data, error } = await supabase.rpc('public_bookable_business_ids');
    if (error) {
        logError('PublicCatalog', 'Failed to read bookable businesses', error);
        return { ok: false, error };
    }
    return { ok: true, ids: Array.isArray(data) ? data.map(String) : [] };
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
