'use client';

import { NO_SCHEDULE_CONFLICTS } from '@shared-client/scheduleConflicts';
import { cycleDaysFrom, cycleForEditing, cyclePresetOf, cycleSaveFrom, cycleWorkCount, presetCycleDays, wholeCycle } from '@shared-client/scheduleCycle';
import { clsx } from 'clsx';
import { Copy } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { CycleFields, cycleOutsideBranch, cycleTemplate, type CycleDraft } from './CycleFields';
import { BranchHoursLink } from './DayEditDialog';
import { DayHoursEditor } from './DayHoursEditor';
import { ConflictList } from './ScheduleConflicts';
import { postSchedule, ScheduleWriteError } from './scheduleApi';
import { branchFit, branchHoursOn, branchRowsToWeek, cloneDay, dayTimesFilled, formatScheduleDate, formatScheduleDay, hasWorkingDays, lostWorkDays, rangesLabel, weekInWords, wholeWeek, type BranchHoursRow } from './scheduleDays';
import { useBranchHours } from './useBranchHours';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { formatBookingWeekday } from '@/lib/bookingCalendarDate';
import { emptyWeek, validatePublishSchedule, type PlannedWeek, type PublishSchedule, type ScheduleSnapshot, type WeekPlan } from '@/lib/scheduling/model';

const WEEKDAYS = ['1', '2', '3', '4', '5', '6', '7'];
const chipClass = (active: boolean) => clsx(
    'min-h-[44px] rounded-full border px-3 text-sm font-medium',
    active
        ? 'border-[var(--accent-primary)] bg-[color:color-mix(in_srgb,var(--accent-primary)_12%,transparent)] text-[var(--text-primary)]'
        : 'border-[var(--border-default)] text-[var(--text-secondary)]',
);

/** One regular schedule of the master; `from` is set for a planned one, `cycle` for a shift cycle (then `days` is an empty week). */
type Base = { days: WeekPlan; branchId: string; source: string; from?: string; cycle?: CycleDraft };
type Loaded = { current: Base; planned: Base[] };

/** The week that will be in force on `date`: the planned one with the latest start, else the current one. */
function weekOn(loaded: Loaded, date: string): Base {
    return loaded.planned.filter(week => week.from! <= date).pop() ?? loaded.current;
}

/** Nothing is set and nothing is planned: the first schedule of this master. */
function isFirst(loaded: Loaded): boolean {
    return loaded.current.source === 'unconfigured' && loaded.planned.length === 0;
}

/** A regular schedule as read: a week, or a shift cycle shown from its first working day (20261231350000). */
function readBase(value: { days: unknown; cycleLength?: number | null; cycleStart?: string | null; from?: string }, today: string):
    Pick<Base, 'days' | 'cycle'> {
    if (value.cycleLength) {
        const days = wholeCycle(value.days, value.cycleLength);
        const savedFrom = value.cycleStart ?? value.from;
        if (!days || !savedFrom) throw new Error('week_incomplete');
        return { days: emptyWeek(), cycle: { length: value.cycleLength, ...cycleForEditing(days, value.cycleLength, savedFrom, today) } };
    }
    // A partly read week must not be filled up with days off: saving it would wipe them (B-013).
    const week = wholeWeek(value.days);
    if (!week) throw new Error('week_incomplete');
    return { days: week };
}

/**
 * The regular schedule: «По дням недели» (which weekdays the master works and the hours, repeated
 * every week from the chosen date) or «Сменный» (2/2, 3/3 or an own cycle of N days from its first
 * day). Opens with the schedule in force (read only); ones already saved for a later date are
 * listed above it. Saving asks once, then publishes. A master without any schedule is offered the
 * hours of the branch, and the first week is saved without a question: there is nothing to lose.
 */
export function WeekEditor({ endpoint, snapshot, branches, homeBranchId, onSaved }: {
    endpoint: string;
    snapshot: ScheduleSnapshot;
    branches: { id: string; name: string }[];
    homeBranchId: string;
    onSaved: (message: string) => Promise<void> | void;
}) {
    const { t, locale } = useLanguage();
    const loadBranchHours = useBranchHours();
    const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [loaded, setLoaded] = useState<Loaded | null>(null);
    const [days, setDays] = useState<WeekPlan>(emptyWeek);
    const [mode, setMode] = useState<'week' | 'cycle'>('week');
    const [cycle, setCycle] = useState<CycleDraft | null>(null);
    const [branchId, setBranchId] = useState(homeBranchId);
    const [from, setFrom] = useState(snapshot.today);
    const [saving, setSaving] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [conflicts, setConflicts] = useState(NO_SCHEDULE_CONFLICTS);
    const [copyFrom, setCopyFrom] = useState<string | null>(null);
    const [copyTo, setCopyTo] = useState<Set<string>>(new Set());
    const [branchRows, setBranchRows] = useState<BranchHoursRow[] | null>(null);
    /** The branch hours put into the form of a master without a schedule. */
    const [offer, setOffer] = useState<WeekPlan | null>(null);
    const [branchProblem, setBranchProblem] = useState(false);
    const sequence = useRef(0);
    const today = snapshot.today;
    const base = useMemo(() => (loaded ? weekOn(loaded, from) : null), [loaded, from]);
    const fromRef = useRef(from);
    const first = loaded !== null && isFirst(loaded);

    const load = useCallback(async () => {
        const requestId = ++sequence.current;
        setStatus('loading');
        try {
            // cycles=1: this form knows shift cycles (an older app is refused one).
            const response = await fetch(`${endpoint}?draftKind=week&draftDate=${encodeURIComponent(today)}&cycles=1`, { cache: 'no-store' });
            const payload = await response.json();
            if (!response.ok || !payload.ok) throw new Error(payload.message);
            if (requestId !== sequence.current) return;
            const knownBranch = (id: string | null) => (id && branches.some(b => b.id === id) ? id : homeBranchId);
            const planned = ((payload.data.planned ?? []) as PlannedWeek[]).map(item =>
                ({ ...readBase(item, today), branchId: knownBranch(item.branchId), source: 'week', from: item.from }));
            const next: Loaded = { current: { ...readBase(payload.data, today), branchId: knownBranch(payload.data.branchId), source: payload.data.source }, planned };
            const shown = weekOn(next, fromRef.current);
            const rows = isFirst(next) ? await loadBranchHours(shown.branchId).catch(() => []) : [];
            if (requestId !== sequence.current) return;
            const open = rows.length ? branchRowsToWeek(rows) : null;
            const offered = open && hasWorkingDays(open) ? open : null;
            setOffer(offered);
            setLoaded(next); setDays(offered ?? shown.days); setBranchId(shown.branchId); setCycle(shown.cycle ?? null); setMode(shown.cycle ? 'cycle' : 'week');
            if (shown.cycle) { fromRef.current = cycleSaveFrom(shown.cycle.start, today); setFrom(fromRef.current); }
            setStatus('ready');
        } catch {
            if (requestId === sequence.current) setStatus('error');
        }
    }, [endpoint, today, branches, homeBranchId, loadBranchHours]);

    useEffect(() => {
        let active = true;
        setBranchRows(null);
        loadBranchHours(branchId).then(rows => { if (active) setBranchRows(rows); })
            .catch(() => { /* Unknown branch hours: the server still checks them on save. */ });
        return () => { active = false; };
    }, [branchId, loadBranchHours]);

    // Reload when the schedule changes elsewhere (a day saved, an absence) only if nothing is being edited.
    const dirty = useMemo(() => Boolean(base) && (branchId !== base?.branchId || mode !== (base?.cycle ? 'cycle' : 'week')
        || (mode === 'week' ? JSON.stringify(days) !== JSON.stringify(base?.days) : JSON.stringify(cycle) !== JSON.stringify(base?.cycle))),
    [base, days, branchId, mode, cycle]);
    const dirtyRef = useRef(dirty);
    useEffect(() => { dirtyRef.current = dirty; }, [dirty]);
    useEffect(() => { if (!dirtyRef.current) void load(); }, [load, snapshot.revision]);

    const weekdayName = (key: string) => {
        const name = formatBookingWeekday(new Date(Date.UTC(2026, 0, 4 + Number(key))), 'UTC', locale);
        return name.charAt(0).toUpperCase() + name.slice(1);
    };

    /** The form shows one regular schedule as it is. */
    function show(week: Base) {
        setDays(week.days); setBranchId(week.branchId); setCycle(week.cycle ?? null); setMode(week.cycle ? 'cycle' : 'week');
        if (week.cycle) { fromRef.current = cycleSaveFrom(week.cycle.start, today); setFrom(fromRef.current); }
    }

    /** Another start date shows the week in force on it, unless something is being edited. */
    function moveTo(date: string) {
        fromRef.current = date;
        setFrom(date); setError(''); setNotice(''); setConflicts(NO_SCHEDULE_CONFLICTS); setBranchProblem(false);
        if (loaded && !dirty) show(weekOn(loaded, date));
    }

    function clearMessages() { setError(''); setNotice(''); setConflicts(NO_SCHEDULE_CONFLICTS); setBranchProblem(false); }

    function change(next: WeekPlan) { setDays(next); clearMessages(); }

    /** A cycle's first day decides the date it is saved from: that day, or today when it is past. */
    function changeCycle(next: CycleDraft) {
        setCycle(next); clearMessages();
        fromRef.current = cycleSaveFrom(next.start, today); setFrom(fromRef.current);
    }

    function switchMode(next: 'week' | 'cycle') {
        if (next === mode) return;
        setMode(next); clearMessages();
        if (next === 'cycle') changeCycle(cycle ?? { length: 4, start: from, days: presetCycleDays(2, 2, cycleTemplate(days)) });
    }

    function toggleDay(key: string, works: boolean) {
        if (!works) { change({ ...days, [key]: { intervals: [], breaks: [] } }); return; }
        // A newly ticked day takes the hours of the first working day, else of the branch on that day, else empty times to fill in.
        const template = WEEKDAYS.map(k => days[k]).find(day => day.intervals.length && dayTimesFilled(day));
        const open = branchRows ? branchHoursOn(branchRows, Number(key)) : [];
        change({ ...days, [key]: cloneDay(template ?? { intervals: open.length ? open : [{ start: '', end: '' }], breaks: [] }) });
    }

    function applyCopy() {
        if (!copyFrom) return;
        const next = { ...days };
        for (const key of copyTo) next[key] = cloneDay(days[copyFrom]);
        change(next); setCopyFrom(null); setCopyTo(new Set());
    }

    async function fillFromBranch() {
        setError(''); setNotice('');
        try {
            const rows = await loadBranchHours(branchId);
            if (!rows.length) { setBranchProblem(true); setError(t('scheduleForm.noBranchHours')); return; }
            change(branchRowsToWeek(rows)); setNotice(t('scheduleForm.branchFilled'));
        } catch { setError(t('scheduleForm.branchHoursLoadError')); }
    }

    /** What «Сохранить» publishes: the week, or the cycle turned to start on the date it is saved from. */
    function command(): PublishSchedule {
        if (mode === 'cycle' && cycle) {
            return { kind: 'week', from, branchId, expectedRevision: snapshot.revision,
                days: cycleDaysFrom(cycle.days, cycle.length, cycle.start, from), cycleLength: cycle.length };
        }
        return { kind: 'week', from, branchId, expectedRevision: snapshot.revision, days };
    }

    function requestSave() {
        clearMessages();
        const edited = mode === 'cycle' && cycle ? Object.values(cycle.days) : WEEKDAYS.map(key => days[key]);
        if (edited.some(day => !dayTimesFilled(day))) { setError(t('scheduleForm.timesRequired')); return; }
        if (!from || from < today) { setError(t('scheduleForm.pastError')); return; }
        try { validatePublishSchedule(command()); }
        catch { setError(t('scheduling.invalid')); return; }
        if (branchRows && mode === 'cycle' && cycle) {
            const outside = cycleOutsideBranch(branchRows, cycle);
            if (outside.length) {
                setBranchProblem(true);
                setError(t('scheduleCycle.outsideDays').replace('{days}', outside.map(key => t('scheduleCycle.day').replace('{n}', key)).join(', ')));
                return;
            }
        } else if (branchRows) {
            const closed = WEEKDAYS.filter(key => branchFit(branchRows, Number(key), days[key]) === 'closed');
            const outside = WEEKDAYS.filter(key => branchFit(branchRows, Number(key), days[key]) === 'outside');
            if (closed.length || outside.length) {
                setBranchProblem(true);
                setError([
                    closed.length ? t('scheduleForm.weekClosedDays').replace('{days}', closed.map(weekdayName).join(', ')) : '',
                    outside.length ? t('scheduleForm.weekOutsideDays').replace('{days}', outside.map(weekdayName).join(', ')) : '',
                ].filter(Boolean).join(' '));
                return;
            }
        }
        if (first && mode === 'week' && hasWorkingDays(days)) void save();
        else setConfirming(true);
    }

    async function save() {
        setSaving(true);
        try {
            await postSchedule(endpoint, command(), t('scheduleForm.saveError'));
            setConfirming(false);
            // Back to today's week, read again: the saved one is now either it or in the planned list.
            fromRef.current = today;
            setFrom(today); setLoaded(null);
            await Promise.all([
                onSaved(from > today ? t('scheduleForm.weekSavedFrom').replace('{date}', formatScheduleDate(from, locale, today)) : t('scheduleForm.weekSaved')),
                load(),
            ]);
        } catch (cause) {
            setConfirming(false);
            if (cause instanceof ScheduleWriteError) {
                setConflicts(cause.conflicts);
                setBranchProblem(cause.code === 'SCHEDULE_OUTSIDE_BRANCH_HOURS');
                setError(cause.code === 'SCHEDULE_OUTSIDE_BRANCH_HOURS' ? t('scheduleForm.serverOutsideBranch') : cause.message);
            }
            else setError(t('scheduleForm.genericError'));
        } finally { setSaving(false); }
    }

    if (status === 'loading' && !base) return <div role="status" aria-busy="true" className="space-y-2">
        {WEEKDAYS.map(key => <Skeleton key={key} className="h-12 w-full" />)}
    </div>;
    if (status === 'error' && !base) return <AlertBanner variant="danger" message={`${t('scheduleForm.weekLoadError')} ${t('scheduleForm.notLoadedHint')}`}
        action={<Button type="button" size="sm" variant="outline" onClick={() => void load()}>{t('scheduleForm.retry')}</Button>} />;

    const offered = offer !== null && mode === 'week' && JSON.stringify(days) === JSON.stringify(offer);
    const lost = base && !base.cycle && mode === 'week' ? lostWorkDays(base.days, days) : [];
    const noWork = mode === 'cycle' && cycle ? cycleWorkCount(cycle.days, cycle.length) === 0 : !hasWorkingDays(days);
    const nextPlanned = loaded?.planned.find(week => week.from! > from);
    const overridden = nextPlanned ? t('scheduleForm.plannedOverrides').replaceAll('{date}', formatScheduleDate(nextPlanned.from!, locale, today)) : '';
    const cycleSummary = (value: CycleDraft) => {
        const preset = cyclePresetOf(value.days, value.length);
        const hours = Object.values(value.days).find(day => day.intervals.length);
        return [
            preset === 'custom'
                ? t('scheduleCycle.summaryCustom').replace('{work}', String(cycleWorkCount(value.days, value.length))).replace('{count}', String(value.length))
                : t('scheduleCycle.summaryPreset').replace('{preset}', preset),
            hours ? rangesLabel(hours.intervals) : '',
        ].filter(Boolean).join(' ');
    };
    const summary = (week: Base) => [
        ...(week.cycle ? [cycleSummary(week.cycle)] : weekInWords(week.days, locale, t('scheduling.off').toLowerCase())),
        ...(week.branchId === homeBranchId ? [] : [branches.find(b => b.id === week.branchId)?.name ?? '']),
    ].filter(Boolean).join(' · ');

    return <div className="space-y-4">
        {offered && <AlertBanner variant="info" title={t('scheduleForm.offerTitle').replace('{hours}', weekInWords(days, locale, t('scheduling.off').toLowerCase()).join(' · '))}
            message={t('scheduleForm.offerText')}
            action={<Button type="button" isLoading={saving} disabled={saving} onClick={requestSave}>{t('scheduleForm.saveWeek')}</Button>} />}
        {base?.source === 'unconfigured' && !dirty && <AlertBanner variant="info" compact message={t('scheduleForm.weekNotSet')} />}
        {loaded && loaded.planned.length > 0 && <Card padding="none" className="divide-y divide-[var(--border-subtle)]">
            {loaded.planned.map(week => {
                const editing = base === week;
                return <div key={week.from} data-testid={`planned-week-${week.from}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                    <div className="min-w-0 flex-1 basis-48">
                        <p className="font-medium text-[var(--text-primary)]">{t('scheduleForm.plannedTitle').replace('{date}', formatScheduleDate(week.from!, locale, today))}</p>
                        <p className="text-sm text-[var(--text-muted)]">{summary(week)}</p>
                    </div>
                    <Button type="button" size="sm" variant="outline" disabled={saving || dirty} onClick={() => moveTo(editing ? today : week.from!)}>
                        {t(editing ? 'scheduleForm.plannedBack' : 'scheduleForm.plannedOpen')}
                    </Button>
                </div>;
            })}
        </Card>}
        {base?.from && <AlertBanner variant="info" compact message={t('scheduleForm.plannedEditing').replace('{date}', formatScheduleDate(base.from, locale, today))} />}
        {dirty && overridden && <AlertBanner variant="warning" compact message={overridden} />}
        <div role="radiogroup" aria-label={t('scheduleCycle.modeLabel')} className="flex flex-wrap gap-2">
            {(['week', 'cycle'] as const).map(item => <button key={item} type="button" role="radio" aria-checked={mode === item} disabled={saving}
                className={chipClass(mode === item)} onClick={() => switchMode(item)}>
                {t(item === 'week' ? 'scheduleCycle.modeWeek' : 'scheduleCycle.modeCycle')}
            </button>)}
        </div>
        {mode === 'cycle' && cycle && <CycleFields draft={cycle} today={today} disabled={saving} onChange={changeCycle} />}
        {mode === 'week' && <Card padding="none" className="divide-y divide-[var(--border-subtle)]">
            {WEEKDAYS.map(key => {
                const day = days[key];
                const works = day.intervals.length > 0;
                const name = weekdayName(key);
                const open = branchRows ? branchHoursOn(branchRows, Number(key)) : null;
                const fit = branchRows ? branchFit(branchRows, Number(key), day) : 'ok';
                return <div key={key} className="space-y-2 px-4 py-3">
                    {/* On a phone the hours of a working day take the line under its name. */}
                    <div className="flex flex-wrap items-start gap-x-4 gap-y-1 sm:gap-y-2">
                        <label className="flex min-h-[44px] flex-1 cursor-pointer items-center gap-3 font-medium text-[var(--text-primary)] sm:min-w-[10rem] sm:flex-none">
                            <input type="checkbox" className="h-5 w-5 accent-[var(--accent-primary)]" checked={works} disabled={saving}
                                aria-label={`${name}: ${t('scheduleForm.weekWorks')}`}
                                onChange={e => toggleDay(key, e.target.checked)} />
                            <span>{name}</span>
                        </label>
                        <div className={clsx('min-w-0 sm:flex-1', works ? 'order-last w-full sm:order-none sm:w-auto' : 'text-right sm:text-left')}>
                            {works
                                ? <DayHoursEditor day={day} name={name} disabled={saving} onChange={value => change({ ...days, [key]: value })} />
                                : <p className="flex min-h-[44px] items-center justify-end text-[var(--text-muted)] sm:justify-start">{t('scheduling.off')}</p>}
                            {/* The same hours as the branch need no reminder of them. */}
                            {open && !(works && rangesLabel(open) === rangesLabel(day.intervals)) && <p className={clsx('text-xs', fit === 'ok' ? 'text-[var(--text-muted)]' : 'font-semibold text-[var(--status-danger)]')}>
                                {open.length ? t('scheduleForm.branchHoursShort').replace('{hours}', rangesLabel(open)) : t('scheduleForm.branchClosedShort')}
                            </p>}
                        </div>
                        {works && <button type="button" disabled={saving}
                            className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-[var(--accent-primary)] hover:underline disabled:opacity-50"
                            onClick={() => { setCopyFrom(copyFrom === key ? null : key); setCopyTo(new Set()); }}
                            aria-expanded={copyFrom === key} aria-label={t('scheduleForm.copyTo')}>
                            <Copy size={16} aria-hidden="true" className="sm:hidden" />
                            <span className="sm:hidden">{t('scheduleForm.copyShort')}</span>
                            <span className="hidden sm:inline">{t('scheduleForm.copyTo')}</span>
                        </button>}
                    </div>
                    {works && copyFrom === key && <div className="space-y-3 rounded-[var(--radius-md)] bg-[var(--surface-emphasis)] p-3">
                        <p className="text-sm font-medium text-[var(--text-primary)]">{t('scheduleForm.copyTitle').replace('{day}', name)}</p>
                        <div className="flex flex-wrap gap-2">
                            {WEEKDAYS.filter(k => k !== key).map(k => <button key={k} type="button" aria-pressed={copyTo.has(k)} className={chipClass(copyTo.has(k))}
                                onClick={() => setCopyTo(previous => { const next = new Set(previous); if (next.has(k)) next.delete(k); else next.add(k); return next; })}>
                                {weekdayName(k)}
                            </button>)}
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Button type="button" variant="ghost" onClick={() => setCopyTo(new Set(['1', '2', '3', '4', '5'].filter(k => k !== key)))}>{t('scheduleForm.copyWeekdays')}</Button>
                            <Button type="button" variant="ghost" onClick={() => setCopyTo(new Set(WEEKDAYS.filter(k => k !== key)))}>{t('scheduleForm.copyAll')}</Button>
                            <span className="flex-1" />
                            <Button type="button" variant="ghost" onClick={() => setCopyFrom(null)}>{t('scheduleForm.cancel')}</Button>
                            <Button type="button" variant="secondary" disabled={!copyTo.size} onClick={applyCopy}>{t('scheduleForm.copyApply')}</Button>
                        </div>
                    </div>}
                </div>;
            })}
        </Card>}

        <div className="grid gap-4 sm:grid-cols-2">
            {mode === 'week' && <Input type="date" label={t('scheduleForm.weekStart')} min={today} value={from} disabled={saving} required
                onChange={e => moveTo(e.target.value)} />}
            {branches.length > 1 && <Select label={t('scheduleForm.branch')} value={branchId} disabled={saving}
                onChange={e => { setBranchId(e.target.value); setError(''); }}>
                {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>}
        </div>

        {notice && <AlertBanner variant="success" compact message={notice} />}
        {error && !conflicts.total && <div><AlertBanner variant="danger" compact message={error} />{branchProblem && <BranchHoursLink branchId={branchId} />}</div>}
        <ConflictList conflicts={conflicts} timezone={snapshot.timezone} />

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <Button type="button" disabled={saving || !dirty} onClick={requestSave}>{t('scheduleForm.saveWeek')}</Button>
            {mode === 'week' && <Button type="button" variant="outline" disabled={saving} onClick={() => void fillFromBranch()}>{t('scheduleForm.fillFromBranch')}</Button>}
            {dirty && !offered && <>
                <Button type="button" variant="ghost" disabled={saving} onClick={() => { if (base) { show(base); clearMessages(); } }}>{t('scheduleForm.discard')}</Button>
                <span className="text-sm text-[var(--status-warning)]">{t('scheduleForm.unsaved')}</span>
            </>}
        </div>

        <ConfirmDialog open={confirming} onClose={() => setConfirming(false)} onConfirm={() => void save()} isLoading={saving}
            confirmVariant={noWork || lost.length ? 'danger' : 'primary'}
            title={t(noWork ? 'scheduleForm.weekEmptyTitle' : lost.length ? 'scheduleForm.weekLosesTitle' : mode === 'cycle' ? 'scheduleCycle.confirmTitle' : 'scheduleForm.weekConfirmTitle')}
            message={<div className="type-body space-y-3 text-[var(--text-secondary)]">
                {noWork && <p>{t('scheduleForm.weekEmptyText')}</p>}
                {lost.length > 0 && <p className="font-semibold text-[var(--text-primary)]">{t('scheduleForm.weekLosesText').replace('{days}', lost.map(weekdayName).join(', '))}</p>}
                {mode === 'cycle' && cycle
                    ? <p>{t('scheduleCycle.confirmText').replace('{count}', String(cycle.length)).replace('{start}', formatScheduleDay(cycle.start, locale))
                        .replace('{date}', formatScheduleDay(from, locale))}</p>
                    : <p>{t('scheduleForm.weekConfirmText').replace('{date}', formatScheduleDay(from, locale))}</p>}
                {overridden && <p>{overridden}</p>}
            </div>}
            confirmLabel={t('scheduleForm.saveWeek')} cancelLabel={t('scheduleForm.cancel')} />
    </div>;
}
