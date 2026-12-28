import { RANKING_CITIES, isRankingCity, type RankingCity } from '@shared-client/rankings';

import { isSupabaseServiceRoleConfigured } from '@/lib/env';
import { logError } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbTableClient } from '@/lib/supabaseTypes';

/**
 * Audit P2 (docs/AUDIT_2026-12-21.md, decision of 21 December 2026): the public master ranking /top and
 * the team-only «Индекс работы» show only where there is enough data. A ranking city is open when at
 * least this many distinct businesses with reviews (approved, in the catalogue, not opted out of the rankings) have an
 * active branch there. Until then both stay hidden; the threshold opens them by itself.
 */
export const TOP_MIN_BUSINESSES_WITH_REVIEWS = 10;

type BranchCityRow = { biz_id: string; city: string | null };

/** Cities (RANKING_CITIES order) with at least `min` distinct businesses among the rows. Pure, for tests. */
export function openCitiesFromBranches(rows: readonly BranchCityRow[], min = TOP_MIN_BUSINESSES_WITH_REVIEWS): RankingCity[] {
    const perCity = new Map<RankingCity, Set<string>>();
    for (const row of rows) {
        if (!isRankingCity(row.city)) continue;
        const set = perCity.get(row.city) ?? new Set<string>();
        set.add(String(row.biz_id));
        perCity.set(row.city, set);
    }
    return RANKING_CITIES.filter((city) => (perCity.get(city)?.size ?? 0) >= min);
}

/**
 * Reads the open cities. Throws on a failed read so that unstable_cache never keeps a failure;
 * readOpenRankingCities turns it into «nothing open».
 */
export async function readOpenRankingCitiesUncached(admin: DbTableClient): Promise<RankingCity[]> {
    const { data: businesses, error: bizError } = await admin
        .from('businesses')
        .select('id')
        .eq('is_approved', true)
        .eq('in_catalog', true)
        .eq('ranking_opt_out', false)
        .gt('review_count', 0);
    if (bizError) throw new Error(`businesses: ${bizError.message}`);
    const ids = (businesses ?? []).map((row) => String(row.id));
    // Fewer businesses with reviews than the threshold: no city can be open, skip the second read.
    if (ids.length < TOP_MIN_BUSINESSES_WITH_REVIEWS) return [];

    const { data: branches, error: branchError } = await admin
        .from('branches')
        .select('biz_id,city')
        .eq('is_active', true)
        .not('city', 'is', null)
        .in('biz_id', ids);
    if (branchError) throw new Error(`branches: ${branchError.message}`);
    return openCitiesFromBranches((branches ?? []) as BranchCityRow[]);
}

let cachedOpenCities: (() => Promise<RankingCity[]>) | null = null;

/**
 * next/cache is loaded on the first call, not at import: cabinet services that import this module are also
 * loaded by jsdom component tests, where next/cache cannot be evaluated (no TextEncoder).
 */
async function openCitiesReader(): Promise<() => Promise<RankingCity[]>> {
    if (!cachedOpenCities) {
        const { unstable_cache } = await import('next/cache');
        cachedOpenCities = unstable_cache(
            () => readOpenRankingCitiesUncached(getServiceClient()),
            ['rankings-open-cities-v2'],
            { revalidate: 3600, tags: ['rankings-open-cities'] },
        );
    }
    return cachedOpenCities;
}

/** Open ranking cities, cached for about an hour. A failed read counts as «nothing open» (hidden). */
export async function readOpenRankingCities(): Promise<RankingCity[]> {
    // Public pages also run without server configuration (CI smoke, previews): nothing to read, nothing open.
    // The layout calls this on every page, so the missing key must not raise a console error each time.
    if (!isSupabaseServiceRoleConfigured()) return [];
    try {
        return await (await openCitiesReader())();
    } catch (error) {
        logError('RankingsOpen', 'Failed to read the open ranking cities', error);
        return [];
    }
}

/**
 * Whether the business has an active branch in an open city: the cabinet then shows the ranking cards
 * and «Индекс работы». No open city at all answers without a database read.
 */
export async function isBusinessInOpenRankingCity(admin: DbTableClient, bizId: string): Promise<boolean> {
    const open = await readOpenRankingCities();
    if (open.length === 0) return false;
    const { data, error } = await admin
        .from('branches')
        .select('id')
        .eq('biz_id', bizId)
        .eq('is_active', true)
        .in('city', open)
        .limit(1);
    if (error) {
        logError('RankingsOpen', 'Failed to read the business branches cities', { bizId, error });
        return false;
    }
    return (data ?? []).length > 0;
}
