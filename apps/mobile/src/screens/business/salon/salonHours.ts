/*
 * The working hours by weekday and the closed dates of the salon's branches (GET /api/public/salons/{slug}/hours): the lines under each
 * branch of the salon page, the same as on the website. Read without the Authorization header, so the CDN answer is shared. Without an
 * answer the branches simply have no hours lines.
 */
import { useQuery } from '@tanstack/react-query';
import type { HoursInterval } from '@shared-client/availability';
import type { WeekHours } from '@shared-client/branchHours';
import type { ClosurePeriod } from '@shared-client/branchClosures';

import { apiRequest } from '../../../lib/api';

export type BranchHoursInfo = { week: WeekHours; closures: ClosurePeriod[] };
/** By branch id. */
export type SalonHours = Record<string, BranchHoursInfo>;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null);

function readIntervals(value: unknown): HoursInterval[] {
    return (Array.isArray(value) ? value : []).flatMap((item) => {
        const row = record(item);
        return row && typeof row.start === 'string' && typeof row.end === 'string' ? [{ start: row.start, end: row.end }] : [];
    });
}

/** The `data` of the answer; null when it is not one, and what it cannot read is left out. */
export function readSalonHours(value: unknown): SalonHours | null {
    const answer = record(value);
    if (!answer || !Array.isArray(answer.branches)) return null;
    const branches: SalonHours = {};
    for (const item of answer.branches) {
        const row = record(item);
        if (!row || typeof row.branchId !== 'string') continue;
        const week: Record<number, HoursInterval[]> = {};
        for (const [day, intervals] of Object.entries(record(row.week) ?? {})) if (/^[0-6]$/.test(day)) week[Number(day)] = readIntervals(intervals);
        branches[row.branchId] = {
            week,
            closures: (Array.isArray(row.closures) ? row.closures : []).flatMap((period) => {
                const closed = record(period);
                return closed && DAY_RE.test(String(closed.from)) && DAY_RE.test(String(closed.to))
                    ? [{ from: String(closed.from), to: String(closed.to), note: typeof closed.note === 'string' ? closed.note : null }]
                    : [];
            }),
        };
    }
    return branches;
}

export function useSalonHours(slug: string, enabled: boolean) {
    return useQuery({
        queryKey: ['salon-hours', slug],
        queryFn: async () => {
            const body = record(await apiRequest<unknown>(`/public/salons/${encodeURIComponent(slug)}/hours`, { skipAuth: true }));
            const hours = readSalonHours(body && 'data' in body ? body.data : body);
            if (!hours) throw new Error('Salon hours unavailable');
            return hours;
        },
        enabled,
        staleTime: 5 * 60_000,
        retry: false,
    });
}
