import type { HoursInterval } from '@shared-client/availability';
import { unstable_cache } from 'next/cache';

import { logWarn } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbTableClient } from '@/lib/supabaseTypes';

/** Weekday (0 = Sunday, the `extract(isodow …) % 7` convention of package S) → that day's intervals. */
export type BranchWeekHours = Partial<Record<number, HoursInterval[]>>;

function parseIntervals(value: unknown): HoursInterval[] {
    if (!Array.isArray(value)) return [];
    return value
        .filter((item): item is { start: string; end: string } =>
            !!item && typeof item === 'object'
            && typeof (item as { start?: unknown }).start === 'string'
            && typeof (item as { end?: unknown }).end === 'string')
        .map((item) => ({ start: item.start, end: item.end }))
        .sort((a, b) => a.start.localeCompare(b.start));
}

/**
 * The weekly working hours of a salon's active branches, for the «Открыто до 20:00» line of the salon page
 * (direction C §5.2). `branch_working_hours` has no anonymous read policy, so the service client reads it,
 * scoped to this business and the branches the page already shows. A failed read answers an empty map:
 * the page then says nothing about opening hours instead of failing.
 */
/** Audit A1: the same hours for every visitor, kept for a minute like the page data (publicBusinessPageData). */
export const loadBranchWeekHours = unstable_cache(
    (bizId: string, branchIds: string[]) => readBranchWeekHours(bizId, branchIds),
    ['public-branch-week-hours-v1'],
    { revalidate: 60, tags: ['public-business-page'] },
);

export async function readBranchWeekHours(
    bizId: string,
    branchIds: readonly string[],
    client?: DbTableClient,
): Promise<Record<string, BranchWeekHours>> {
    if (!bizId || branchIds.length === 0) return {};
    try {
        const db = client ?? getServiceClient();
        const { data, error } = await db
            .from('branch_working_hours')
            .select('branch_id, day_of_week, intervals')
            .eq('biz_id', bizId)
            .in('branch_id', [...branchIds]);
        if (error) {
            logWarn('PublicBranchHours', 'Branch working hours read failed', error);
            return {};
        }
        const out: Record<string, BranchWeekHours> = {};
        for (const row of (data ?? []) as Array<{ branch_id: string; day_of_week: number; intervals: unknown }>) {
            if (!branchIds.includes(row.branch_id)) continue;
            const day = Number(row.day_of_week);
            if (!Number.isInteger(day) || day < 0 || day > 6) continue;
            (out[row.branch_id] ??= {})[day] = parseIntervals(row.intervals);
        }
        return out;
    } catch (error) {
        logWarn('PublicBranchHours', 'Branch working hours read failed', error);
        return {};
    }
}
