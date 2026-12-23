import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { readClosedDay, type ClosedDay } from '@shared-client/branchClosures';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import { useCurrentStaff } from '../../hooks/useCurrentStaff';
import { useNow } from '../../hooks/useNow';
import { apiRequest } from '../../lib/api';
import { STAFF_ID_HEADER } from '../../lib/staffSelectionStorage';
import { supabase } from '../../lib/supabase';
import { businessTodayYmd, businessWeekYmds } from '../../utils/businessWeek';

export type TimeRange = { start: string; end: string };

/** One business day of the master's schedule. */
export type ScheduleDayView = {
    date: string;
    kind: 'working' | 'off' | 'absence' | 'unconfigured';
    intervals: TimeRange[];
    breaks: TimeRange[];
    branchId: string | null;
    /** The branch is closed for this day: until when and the words of the manager. */
    closed?: ClosedDay;
};

/** A day of GET /api/staff/me/schedule (apps/web/src/lib/scheduling/model.ts). */
type EffectiveDay = {
    date: string;
    intervals: TimeRange[];
    breaks: TimeRange[];
    branch_id: string | null;
    source: 'week' | 'day' | 'absence' | 'unconfigured';
    /** Only with source 'absence'; an older server does not send it. */
    time_off_kind?: 'absence' | 'day_off';
    /** The branch is closed for this day: no hours, whatever the schedule under it says. An older server does not send it. */
    branch_closed?: boolean;
    branch_closed_until?: string;
    branch_closed_note?: string | null;
};

function ranges(value: unknown): TimeRange[] {
    return Array.isArray(value)
        ? value.filter((range): range is TimeRange => !!range && typeof range.start === 'string' && typeof range.end === 'string')
        : [];
}

export function dayFromEffective(day: EffectiveDay): ScheduleDayView {
    const intervals = ranges(day.intervals);
    const kind = day.source === 'unconfigured' ? 'unconfigured'
        : day.source === 'absence' ? (day.time_off_kind === 'day_off' ? 'off' : 'absence')
            : intervals.length > 0 ? 'working' : 'off';
    const closed = day.branch_closed ? readClosedDay({ until: day.branch_closed_until ?? day.date, note: day.branch_closed_note }) : null;
    return { date: day.date, kind, intervals, breaks: ranges(day.breaks), branchId: day.branch_id ?? null, ...(closed ? { closed } : {}) };
}

/** The schedule days from `from` to `to` (S3), with the master's Bearer token and card. */
export async function loadStaffSchedule(staffId: string, from: string, to: string): Promise<Map<string, ScheduleDayView>> {
    const response = await apiRequest<{ ok?: boolean; data?: { days?: EffectiveDay[] } }>(
        `/api/staff/me/schedule?from=${from}&to=${to}`,
        { headers: { [STAFF_ID_HEADER]: staffId } },
    );
    if (!response?.ok || !Array.isArray(response.data?.days)) throw new Error('Unexpected schedule response');
    return new Map(response.data.days.map((day) => [day.date, dayFromEffective(day)]));
}

export function useStaffScheduleData() {
    const currentStaff = useCurrentStaff();
    const staff = currentStaff.staffInfo;
    const [refreshing, setRefreshing] = useState(false);
    const tz = resolveBusinessTimeZone(staff?.business?.tz);
    const { now } = useNow();
    // Weeks follow the business day, not the phone's (ARCH-11).
    const weeks = [businessWeekYmds(0, tz, now), businessWeekYmds(1, tz, now)];
    const from = weeks[0][0];
    const to = weeks[1][6];

    const scheduleQuery = useQuery({
        queryKey: ['staff-schedule', staff?.id, from, to],
        queryFn: () => (staff ? loadStaffSchedule(staff.id, from, to) : Promise.resolve(new Map<string, ScheduleDayView>())),
        enabled: !!staff,
    });
    const branchesQuery = useQuery({
        queryKey: ['staff-schedule-branches', staff?.biz_id],
        queryFn: async () => {
            if (!staff) return new Map<string, string>();
            const { data, error } = await supabase.from('branches').select('id, name').eq('biz_id', staff.biz_id);
            if (error) throw error;
            return new Map(((data ?? []) as { id: string; name: string }[]).map((branch) => [branch.id, branch.name]));
        },
        enabled: !!staff,
    });

    const onRefresh = async () => {
        setRefreshing(true);
        try {
            await Promise.all([scheduleQuery.refetch(), branchesQuery.refetch()]);
        } finally {
            setRefreshing(false);
        }
    };

    return {
        staff,
        needsSelection: currentStaff.needsSelection,
        staffLoading: currentStaff.isLoading,
        staffError: currentStaff.error,
        weeks,
        today: businessTodayYmd(tz, now),
        days: scheduleQuery.data,
        branchNames: branchesQuery.data ?? new Map<string, string>(),
        isLoading: scheduleQuery.isLoading,
        error: scheduleQuery.error as Error | null,
        refreshing,
        onRefresh,
    };
}
