import { isRankingCity, isRankingPeriodKind, isSpecialtySlug, type RankingBadge } from '@shared-client/rankings';

import { logWarn } from '@/lib/log';
import type { DbRpcClient } from '@/lib/supabaseTypes';

/** staff_ranking_badges answers at most this many masters per call. */
const MAX_IDS = 200;

type BadgeRow = { staff_id: string; place: number; period_kind: string; period_start: string; city: string; specialty: string };

/** A database row as the public DTO `badge`; anything unknown (a newer server) is dropped. */
export function toRankingBadge(row: Partial<BadgeRow> | null | undefined): RankingBadge | null {
    if (!row || typeof row.place !== 'number' || typeof row.period_start !== 'string') return null;
    if (!isRankingPeriodKind(row.period_kind) || !isRankingCity(row.city) || !isSpecialtySlug(row.specialty)) return null;
    return { place: row.place, period_kind: row.period_kind, period_start: row.period_start, city: row.city, specialty: row.specialty };
}

/**
 * The ranking badge of each master (docs/RATINGS_V2.md §3): the best place of the last 12 months while
 * the master consents and the business takes part. Public data (anon may call the RPC). A failed read
 * returns no badges: the badge is decoration, the page must not fail because of it.
 */
export async function readStaffRankingBadges(client: DbRpcClient, staffIds: string[]): Promise<Map<string, RankingBadge>> {
    const ids = [...new Set(staffIds.filter(Boolean))].slice(0, MAX_IDS);
    const badges = new Map<string, RankingBadge>();
    if (ids.length === 0) return badges;
    const { data, error } = await client.rpc('staff_ranking_badges', { p_staff_ids: ids });
    if (error) {
        logWarn('RankingBadges', 'staff_ranking_badges failed; masters are shown without badges', { code: error.code });
        return badges;
    }
    for (const row of (Array.isArray(data) ? data : []) as BadgeRow[]) {
        const badge = toRankingBadge(row);
        if (badge) badges.set(row.staff_id, badge);
    }
    return badges;
}
