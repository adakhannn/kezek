import { useCallback, useEffect, useRef, useState } from 'react';
import { cycleForEditing, wholeCycle } from '@shared-client/scheduleCycle';

import { fetchBranchSchedule, fetchScheduleDraft } from './api';
import { draftDays, emptyWeek, hasWorkingDays, sameDays, weekFromBranchHours } from './explicitSchedule';
import type { WeekPlan } from './types';

/** A shift cycle being edited: `start` is its day 1 (may be past), `days` are '1'..'length' (20261231350000). */
export type CycleDraft = { length: number; start: string; days: WeekPlan };

/**
 * What is in force on the server, the starting point of an edit; `from` is set for a planned week,
 * `cycle` for a shift cycle (then `days` is an empty week).
 */
export type ScheduleBase = { days: WeekPlan; branchId: string; source: string; revision: number; dayOff?: boolean; from?: string; cycle?: CycleDraft };

/** A regular schedule as read: a week, or a cycle shown from its first working day; null when not read whole. */
function readWeek(value: { days?: unknown; cycleLength?: number | null; cycleStart?: string | null; from?: string }, today: string):
    Pick<ScheduleBase, 'days' | 'cycle'> | null {
    if (value.cycleLength) {
        const days = wholeCycle(value.days, value.cycleLength);
        const savedFrom = value.cycleStart ?? value.from;
        if (!days || !savedFrom) return null;
        return { days: emptyWeek(), cycle: { length: value.cycleLength, ...cycleForEditing(days, value.cycleLength, savedFrom, today) } };
    }
    const days = draftDays(value as { days?: WeekPlan }, 'week');
    return days ? { days } : null;
}

/** Nothing is set and nothing is planned: the first schedule of this master. */
const isFirst = (current: ScheduleBase, planned: ScheduleBase[]) => current.source === 'unconfigured' && planned.length === 0;

/** The hours of the branch as a master's week; null when there are none, or they could not be read. */
async function branchWeek(bizId: string, branchId: string): Promise<WeekPlan | null> {
    const week = weekFromBranchHours(await fetchBranchSchedule(bizId, branchId).catch(() => []));
    return hasWorkingDays(week) ? week : null;
}

/** The week in force on `date`: the planned one with the latest start, else the current one. */
function baseOn(current: ScheduleBase, planned: ScheduleBase[], date: string): ScheduleBase {
    return planned.filter((week) => !!week.from && week.from <= date).pop() ?? current;
}

/**
 * The editor's working copy: it always starts from the schedule in force and never from an empty
 * form (B-013: an empty week was published over a working one). Until the schedule is read `base`
 * is null and there is nothing to save; a failed read gives `error` and `reload`. A master without
 * any schedule is offered the hours of the branch (`offer`), as on the website.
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
    const [mode, setMode] = useState<'week' | 'cycle'>('week');
    const [cycle, setCycle] = useState<CycleDraft | null>(null);
    const [offer, setOffer] = useState<WeekPlan | null>(null);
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
            const dayRead = kind === 'day' ? draftDays(draft, kind) : null;
            const read: Pick<ScheduleBase, 'days' | 'cycle'> | null = kind === 'week' ? readWeek(draft, date) : dayRead && { days: dayRead };
            if (!read || !Number.isSafeInteger(draft.revision)) throw new Error('schedule_draft_failed');
            if (requestId !== sequence.current) return;
            const knownBranch = (id?: string | null) => (id && branchKey.split(',').includes(id) ? id : homeBranchId);
            const planned = (draft.planned ?? []).map((week): ScheduleBase => {
                const plannedWeek = readWeek(week, date);
                if (!plannedWeek) throw new Error('schedule_draft_failed');
                return { ...plannedWeek, branchId: knownBranch(week.branchId), source: 'week', revision: draft.revision, from: week.from };
            });
            const current: ScheduleBase = {
                days: read.days,
                ...(read.cycle ? { cycle: read.cycle } : {}),
                branchId: knownBranch(draft.branchId),
                source: draft.source ?? '',
                revision: draft.revision,
                dayOff: draft.time_off_kind === 'day_off',
            };
            const shown = baseOn(current, planned, startRef.current);
            const offered = kind === 'week' && isFirst(current, planned) ? await branchWeek(bizId, shown.branchId) : null;
            if (requestId !== sequence.current) return;
            setOffer(offered);
            setDays(offered ?? shown.days);
            setBranchId(shown.branchId);
            setCycle(shown.cycle ?? null);
            setMode(shown.cycle ? 'cycle' : 'week');
            setLoaded({ key: requestKey, current, planned });
        } catch (error) {
            if (requestId === sequence.current) setFailure({ key: requestKey, error });
        }
    }, [bizId, staffId, kind, date, branchKey, homeBranchId]);

    useEffect(() => { void reload(); }, [reload]);

    const ready = loaded && loaded.key === key ? loaded : null;
    const base = ready ? baseOn(ready.current, ready.planned, start) : null;
    const dirty = !!base && (branchId !== base.branchId || mode !== (base.cycle ? 'cycle' : 'week')
        || (mode === 'week' ? !sameDays(days, base.days)
            : !cycle || !base.cycle || cycle.length !== base.cycle.length || cycle.start !== base.cycle.start || !sameDays(cycle.days, base.cycle.days)));
    /** The form shows one regular schedule as it is. */
    const show = (week: ScheduleBase) => {
        setDays(week.days);
        setBranchId(week.branchId);
        setCycle(week.cycle ?? null);
        setMode(week.cycle ? 'cycle' : 'week');
    };
    /** Call with the new start date: an untouched form shows the week in force on it, edits are kept. */
    const showWeekOn = (date: string) => {
        startRef.current = date;
        if (!ready || dirty) return;
        show(baseOn(ready.current, ready.planned, date));
    };
    return {
        base,
        /** The first regular schedule of this master. */
        first: kind === 'week' && !!ready && isFirst(ready.current, ready.planned),
        /** The branch hours put into the form of a master without a schedule. */
        offer,
        planned: ready?.planned ?? [],
        error: failure && failure.key === key ? failure.error : null,
        days,
        setDays,
        branchId,
        setBranchId,
        mode,
        setMode,
        cycle,
        setCycle,
        dirty,
        showWeekOn,
        reload,
    };
}
