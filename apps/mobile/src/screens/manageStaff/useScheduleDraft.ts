import { useCallback, useEffect, useRef, useState } from 'react';

import { fetchScheduleDraft } from './api';
import { draftDays, sameDays } from './explicitSchedule';
import type { WeekPlan } from './types';

/** What is in force on the server, the starting point of an edit; `from` is set for a planned week. */
export type ScheduleBase = { days: WeekPlan; branchId: string; source: string; revision: number; dayOff?: boolean; from?: string };

/** The week in force on `date`: the planned one with the latest start, else the current one. */
function baseOn(current: ScheduleBase, planned: ScheduleBase[], date: string): ScheduleBase {
    return planned.filter((week) => !!week.from && week.from <= date).pop() ?? current;
}

/**
 * The editor's working copy: it always starts from the schedule in force and never from an empty
 * form (B-013: an empty week was published over a working one). Until the schedule is read `base`
 * is null and there is nothing to save; a failed read gives `error` and `reload`.
 * `date`: the business day the schedule is read for; null until it is known. `start`: the day a week
 * is to start on; from a planned week's start on, that week is the one being changed.
 */
export function useScheduleDraft({ bizId, staffId, kind, date, start, branchIds, homeBranchId }: {
    bizId: string;
    staffId: string;
    kind: 'week' | 'day';
    date: string | null;
    start: string;
    branchIds: string[];
    homeBranchId: string;
}) {
    const key = date ? `${kind}:${date}` : '';
    const [loaded, setLoaded] = useState<{ key: string; current: ScheduleBase; planned: ScheduleBase[] } | null>(null);
    const [failure, setFailure] = useState<{ key: string; error: unknown } | null>(null);
    const [days, setDays] = useState<WeekPlan>({});
    const [branchId, setBranchId] = useState(homeBranchId);
    const sequence = useRef(0);
    const startRef = useRef(start);
    useEffect(() => { startRef.current = start; }, [start]);
    const branchKey = branchIds.join(',');

    const reload = useCallback(async () => {
        if (!date) return;
        const requestId = ++sequence.current;
        const requestKey = `${kind}:${date}`;
        setLoaded(null);
        setFailure(null);
        try {
            const draft = await fetchScheduleDraft(bizId, staffId, kind, date);
            const read = draftDays(draft, kind);
            if (!read || !Number.isSafeInteger(draft.revision)) throw new Error('schedule_draft_failed');
            if (requestId !== sequence.current) return;
            const knownBranch = (id?: string | null) => (id && branchKey.split(',').includes(id) ? id : homeBranchId);
            const planned = (draft.planned ?? []).map((week): ScheduleBase => {
                const plannedDays = draftDays(week, 'week');
                if (!plannedDays) throw new Error('schedule_draft_failed');
                return { days: plannedDays, branchId: knownBranch(week.branchId), source: 'week', revision: draft.revision, from: week.from };
            });
            const current: ScheduleBase = {
                days: read,
                branchId: knownBranch(draft.branchId),
                source: draft.source ?? '',
                revision: draft.revision,
                dayOff: draft.time_off_kind === 'day_off',
            };
            const shown = baseOn(current, planned, startRef.current);
            setDays(shown.days);
            setBranchId(shown.branchId);
            setLoaded({ key: requestKey, current, planned });
        } catch (error) {
            if (requestId === sequence.current) setFailure({ key: requestKey, error });
        }
    }, [bizId, staffId, kind, date, branchKey, homeBranchId]);

    useEffect(() => { void reload(); }, [reload]);

    const ready = loaded && loaded.key === key ? loaded : null;
    const base = ready ? baseOn(ready.current, ready.planned, start) : null;
    const dirty = !!base && (branchId !== base.branchId || !sameDays(days, base.days));
    /** Call with the new start date: an untouched form shows the week in force on it, edits are kept. */
    const showWeekOn = (date: string) => {
        startRef.current = date;
        if (!ready || dirty) return;
        const week = baseOn(ready.current, ready.planned, date);
        setDays(week.days);
        setBranchId(week.branchId);
    };
    return {
        base,
        planned: ready?.planned ?? [],
        error: failure && failure.key === key ? failure.error : null,
        days,
        setDays,
        branchId,
        setBranchId,
        dirty,
        showWeekOn,
        reload,
    };
}
