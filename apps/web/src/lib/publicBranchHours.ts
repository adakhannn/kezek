import { hoursWithoutBreaks, localDayAndMinutes, type HoursInterval } from '@shared-client/availability';
import type { ClosurePeriod } from '@shared-client/branchClosures';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import { keepAnswer } from '@/lib/keepAnswer';
import { logWarn } from '@/lib/log';
import { loadPublicBusinessPage } from '@/lib/publicBusinessPageData';
import { askClosuresAhead, closuresUnread, type ClosuresByBranch } from '@/lib/scheduling/branchClosuresPublic';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbTableClient } from '@/lib/supabaseTypes';

/** Weekday (0 = Sunday, the `extract(isodow …) % 7` convention of package S) → that day's intervals, the breaks of the branch left out. */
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
export const loadBranchWeekHours = keepAnswer(
    (bizId: string, branchIds: string[]) => readBranchWeekHours(bizId, branchIds),
    { name: 'public-branch-week-hours-v2', seconds: 60, tag: 'public-business-page' },
);

/** The dates the branches are closed for from `today` on, kept like the hours. A failed read is not kept. */
const loadClosuresAhead = keepAnswer(
    (branchIds: string[], today: string) => askClosuresAhead(getServiceClient(), branchIds, today),
    { name: 'public-branch-closures-v1', seconds: 60, tag: 'public-business-page' },
);

/** The hours of each branch by weekday and the dates it is closed for, the soonest first. */
export type BranchDays = { hours: Record<string, BranchWeekHours>; closures: ClosuresByBranch };

/** What the page of a place says of the days of its branches, from the salon's own today on. What cannot be read is left out. */
export async function loadBranchDays(biz: { id: string; tz?: string | null }, branchIds: string[], now: Date = new Date()): Promise<BranchDays> {
    const today = localDayAndMinutes(now, resolveBusinessTimeZone(biz.tz))?.day ?? now.toISOString().slice(0, 10);
    const [hours, closures] = await Promise.all([
        loadBranchWeekHours(biz.id, branchIds),
        loadClosuresAhead(branchIds, today).catch(closuresUnread),
    ]);
    return { hours, closures };
}

export type PublicSalonHours = {
    /** The answer is kept by the CDN, so the reader finds the salon's «today» itself. */
    tz: string;
    branches: { branchId: string; week: BranchWeekHours; closures: ClosurePeriod[] }[];
};

/**
 * The working hours by weekday and the dates each active branch is closed for from today on, as the rows of «Филиалы» show them: what the
 * app reads for its salon page (GET /api/public/salons/[slug]/hours). Null when no approved business has this slug.
 */
export async function loadPublicSalonHours(slug: string, now: Date = new Date()): Promise<PublicSalonHours | null> {
    const page = await loadPublicBusinessPage(slug);
    if (!page) return null;
    const branchIds = page.branches.map((branch) => branch.id);
    const { hours, closures } = await loadBranchDays(page.biz, branchIds, now);
    return { tz: resolveBusinessTimeZone(page.biz.tz), branches: branchIds.map((branchId) => ({ branchId, week: hours[branchId] ?? {}, closures: closures[branchId] ?? [] })) };
}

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
            .select('branch_id, day_of_week, intervals, breaks')
            .eq('biz_id', bizId)
            .in('branch_id', [...branchIds]);
        if (error) {
            logWarn('PublicBranchHours', 'Branch working hours read failed', error);
            return {};
        }
        const out: Record<string, BranchWeekHours> = {};
        for (const row of (data ?? []) as Array<{ branch_id: string; day_of_week: number; intervals: unknown; breaks?: unknown }>) {
            if (!branchIds.includes(row.branch_id)) continue;
            const day = Number(row.day_of_week);
            if (!Number.isInteger(day) || day < 0 || day > 6) continue;
            (out[row.branch_id] ??= {})[day] = hoursWithoutBreaks(parseIntervals(row.intervals), parseIntervals(row.breaks));
        }
        return out;
    } catch (error) {
        logWarn('PublicBranchHours', 'Branch working hours read failed', error);
        return {};
    }
}
