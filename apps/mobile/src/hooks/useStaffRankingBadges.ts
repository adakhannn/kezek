import { useQuery } from '@tanstack/react-query';
import { isRankingCity, isRankingPeriodKind, isSpecialtySlug, type RankingBadge } from '@shared-client/rankings';

import { logWarn } from '../lib/log';
import { supabase } from '../lib/supabase';

/** staff_ranking_badges answers at most this many masters per call. */
const MAX_IDS = 200;

type BadgeRow = { staff_id?: unknown; place?: unknown; period_kind?: unknown; period_start?: unknown; city?: unknown; specialty?: unknown };

/** A row of staff_ranking_badges as a badge; anything unknown (a newer server) is dropped. */
export function toRankingBadge(row: BadgeRow | null | undefined): RankingBadge | null {
    if (!row || typeof row.place !== 'number' || typeof row.period_start !== 'string') return null;
    if (!isRankingPeriodKind(row.period_kind) || !isRankingCity(row.city) || !isSpecialtySlug(row.specialty)) return null;
    return { place: row.place, period_kind: row.period_kind, period_start: row.period_start, city: row.city, specialty: row.specialty };
}

/**
 * The ranking badge of each master (docs/RATINGS_V2.md §3), as the website's readStaffRankingBadges:
 * the public RPC staff_ranking_badges (anon may call it). A failed read is an empty map — the badge is
 * decoration, a master card never fails because of it.
 */
export async function fetchStaffRankingBadges(staffIds: string[]): Promise<Record<string, RankingBadge>> {
    const ids = [...new Set(staffIds.filter(Boolean))].sort().slice(0, MAX_IDS);
    const badges: Record<string, RankingBadge> = {};
    if (ids.length === 0) return badges;
    try {
        const { data, error } = await supabase.rpc('staff_ranking_badges', { p_staff_ids: ids });
        if (error) {
            logWarn('RankingBadges', 'staff_ranking_badges failed; masters are shown without badges', { code: error.code });
            return badges;
        }
        for (const row of (Array.isArray(data) ? data : []) as BadgeRow[]) {
            const badge = toRankingBadge(row);
            if (badge && typeof row.staff_id === 'string') badges[row.staff_id] = badge;
        }
    } catch (error) {
        logWarn('RankingBadges', 'staff_ranking_badges threw; masters are shown without badges', error);
    }
    return badges;
}

/** Badges of the given masters by id; empty while loading and after a failed read. */
export function useStaffRankingBadges(staffIds: string[]): Record<string, RankingBadge> {
    const key = [...new Set(staffIds.filter(Boolean))].sort().join(',');
    const { data } = useQuery({
        queryKey: ['staffRankingBadges', key],
        queryFn: () => fetchStaffRankingBadges(key ? key.split(',') : []),
        enabled: key.length > 0,
        staleTime: 10 * 60 * 1000,
        retry: false,
    });
    return data ?? EMPTY;
}

const EMPTY: Record<string, RankingBadge> = {};
