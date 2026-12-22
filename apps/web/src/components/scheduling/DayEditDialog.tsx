'use client';

import { NO_SCHEDULE_CONFLICTS } from '@shared-client/scheduleConflicts';
import { clsx } from 'clsx';
import { useEffect, useState } from 'react';

import { DayHoursEditor } from './DayHoursEditor';
import { ConflictList } from './ScheduleConflicts';
import { patchTimeOff, postSchedule, postTimeOff, ScheduleWriteError } from './scheduleApi';
import { branchFit, branchHoursOn, cloneDay, dayTimesFilled, formatScheduleDate, formatScheduleDay, isoWeekday, rangesLabel, type BranchHoursRow } from './scheduleDays';
import { useBranchHours } from './useBranchHours';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { refreshBookingsToDecide } from '@/components/dashboard/useBookingsToDecide';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { Select } from '@/components/ui/Select';
import { validateScheduleDay, type EffectiveDay, type ScheduleDay } from '@/lib/scheduling/model';
import type { TimeOffItem } from '@/lib/scheduling/timeOffServer';

type Mode = 'work' | 'off' | 'regular';

const REASON_MAX = 240;

/**
 * The day card (docs/design/SCHEDULE_SIMPLIFICATION.md, screen 2), on «График» of the team and on a master's page. Two positions:
 * «Работает» (hours, a break, the branch: a change of this date only) and «Не работает» (to which day, a comment: an absence, the
 * same for a day off, a vacation and a sick day), plus «Вернуть обычный график» for a changed date. A day the master is already
 * taken off shows that absence and how to undo it («Вернуть обычный график» before it starts, «Выйти раньше» after). Saving is the
 * confirmation; a refusal keeps the card open with the bookings in the way, and «Не работает» offers to close the days and decide later.
 */
export function DayEditDialog({ day, endpoint, timeOffEndpoint, revision, timezone, today, branches, homeBranchId, staffName, onClose, onSaved }: {
    day: EffectiveDay | null;
    endpoint: string;
    timeOffEndpoint: string;
    revision: number;
    timezone: string;
    /** Today of the business: an absence that began before it is ended early, not cancelled. */
    today: string;
    branches: { id: string; name: string }[];
    homeBranchId: string;
    /** On the team's «График»: whose day it is, shown under the date. */
    staffName?: string;
    onClose: () => void;
    onSaved: (message: string) => Promise<void> | void;
}) {
    const { t, locale } = useLanguage();
    const loadBranchHours = useBranchHours();
    const [mode, setMode] = useState<Mode>('work');
    const [hours, setHours] = useState<ScheduleDay>({ intervals: [{ start: '', end: '' }], breaks: [] });
    const [branchId, setBranchId] = useState(homeBranchId);
    const [offTo, setOffTo] = useState('');
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [conflicts, setConflicts] = useState(NO_SCHEDULE_CONFLICTS);
    const [branchRows, setBranchRows] = useState<BranchHoursRow[] | null>(null);
    const [branchProblem, setBranchProblem] = useState(false);
    // «Не работает» met the rule of the day-off picks (409 day_off_occupied): one more press sets it over the rule.
    const [overRule, setOverRule] = useState<null | { closeWithBookings: boolean }>(null);
    // The absence of a day the master is taken off: undefined while it is read, null when it could not be read.
    const [absence, setAbsence] = useState<TimeOffItem | null | undefined>(undefined);
    const [endReview, setEndReview] = useState(false);

    const absent = day?.source === 'absence';

    useEffect(() => {
        if (!day) return;
        const works = day.intervals.length > 0;
        setMode('work');
        setHours(works ? cloneDay(day) : { intervals: [{ start: '', end: '' }], breaks: [] });
        setBranchId(day.branch_id && branches.some(b => b.id === day.branch_id) ? day.branch_id : homeBranchId);
        setOffTo(day.date); setReason('');
        setError(''); setConflicts(NO_SCHEDULE_CONFLICTS); setSaving(false); setBranchProblem(false); setOverRule(null);
        setAbsence(undefined); setEndReview(false);
    }, [day, branches, homeBranchId]);

    useEffect(() => {
        if (!day || day.source === 'absence' || !branchId) return;
        let active = true;
        setBranchRows(null);
        loadBranchHours(branchId).then(rows => { if (active) setBranchRows(rows); })
            .catch(() => { /* Unknown branch hours: the server still checks them on save. */ });
        return () => { active = false; };
    }, [day, branchId, loadBranchHours]);

    useEffect(() => {
        if (!day || day.source !== 'absence') return;
        let active = true;
        fetch(timeOffEndpoint, { cache: 'no-store' }).then(response => response.json())
            .then((payload: { ok?: boolean; data?: { items?: TimeOffItem[] } }) => {
                if (!active) return;
                const items = payload.ok ? payload.data?.items ?? [] : [];
                setAbsence(items.find(item => !item.cancelled_at && item.date_from <= day.date && day.date <= item.date_to) ?? null);
            })
            .catch(() => { if (active) setAbsence(null); });
        return () => { active = false; };
    }, [day, timeOffEndpoint]);

    if (!day) return null;
    const title = formatScheduleDay(day.date, locale, 'long');
    const weekday = isoWeekday(day.date);
    const branchOpen = branchRows ? branchHoursOn(branchRows, weekday) : null;
    const branchClosed = branchOpen !== null && branchOpen.length === 0;
    const pickedDayOff = absent && day.time_off_kind === 'day_off';
    const now = absent ? t(pickedDayOff ? 'scheduling.off' : 'scheduleForm.statusAbsence')
        : day.intervals.length ? rangesLabel(day.intervals)
            : day.source === 'unconfigured' ? t('scheduleForm.statusUnset') : t('scheduling.off');
    const date = (ymd: string) => formatScheduleDate(ymd, locale, today);
    const clearMessages = () => { setError(''); setConflicts(NO_SCHEDULE_CONFLICTS); setOverRule(null); setBranchProblem(false); };

    async function saveHours() {
        if (!day) return;
        let body: unknown;
        if (mode === 'regular') {
            body = { action: 'reset-day', from: day.date, expectedRevision: revision };
        } else {
            if (!hours.intervals.length || !dayTimesFilled(hours)) { setError(t('scheduleForm.timesRequired')); return; }
            try { validateScheduleDay(hours); } catch { setError(t('scheduling.invalid')); return; }
            const fit = branchRows ? branchFit(branchRows, weekday, hours) : 'ok';
            if (fit !== 'ok') {
                setBranchProblem(true);
                setError(fit === 'closed' ? t('scheduleForm.branchClosedFix')
                    : t('scheduleForm.outsideBranch').replace('{hours}', rangesLabel(branchOpen ?? [])));
                return;
            }
            body = { kind: 'day', from: day.date, branchId, expectedRevision: revision, days: { day: hours } };
        }
        setSaving(true);
        try {
            await postSchedule(endpoint, body, t('scheduleForm.saveError'));
            await onSaved(t(mode === 'regular' ? 'scheduleForm.dayResetSaved' : 'scheduleForm.daySaved').replace('{date}', formatScheduleDay(day.date, locale)));
        } catch (cause) {
            if (cause instanceof ScheduleWriteError) {
                setConflicts(cause.conflicts);
                setBranchProblem(cause.code === 'SCHEDULE_OUTSIDE_BRANCH_HOURS');
                setError(cause.code === 'SCHEDULE_WEEK_REQUIRED' ? t('scheduleForm.weekRequired')
                    : cause.code === 'SCHEDULE_OUTSIDE_BRANCH_HOURS' ? t('scheduleForm.serverOutsideBranch') : cause.message);
            } else setError(t('scheduleForm.genericError'));
        } finally { setSaving(false); }
    }

    /**
     * «Не работает»: the days become an absence. `closeWithBookings` is «Закрыть и решить позже» after the refusal listed the
     * bookings: they stay and wait in «Нужно решить».
     */
    async function saveOff(closeWithBookings: boolean, confirmOverRule = false) {
        if (!day) return;
        if (!offTo || offTo < day.date) { setError(t('scheduleForm.absenceInvalid')); return; }
        setSaving(true); setError(''); setOverRule(null);
        if (!closeWithBookings) setConflicts(NO_SCHEDULE_CONFLICTS);
        try {
            const left = await postTimeOff(timeOffEndpoint, { from: day.date, to: offTo, reason: reason.trim(), closeWithBookings, confirmOverRule }, t('scheduleForm.absenceSaveError'));
            refreshBookingsToDecide();
            await onSaved(left ? t('scheduleForm.closedLater').replace('{count}', String(left))
                : offTo === day.date ? t('teamSchedule.offSaved').replace('{date}', formatScheduleDay(day.date, locale))
                    : t('teamSchedule.offRangeSaved').replace('{from}', date(day.date)).replace('{to}', date(offTo)));
        } catch (cause) {
            if (cause instanceof ScheduleWriteError) {
                if (cause.code === 'day_off_occupied') setOverRule({ closeWithBookings });
                else if (cause.conflicts.total) setConflicts(cause.conflicts);
                setError(cause.message);
            } else setError(t('scheduleForm.genericError'));
        } finally { setSaving(false); }
    }

    /** The absence of this day: cancelled before it starts, ended today after. */
    async function undoAbsence(endEarly: boolean) {
        if (!day || !absence) return;
        setSaving(true); setError('');
        try {
            await patchTimeOff(timeOffEndpoint, endEarly ? { id: absence.id, endEarly: true } : { id: absence.id }, t('scheduleForm.absenceSaveError'));
            refreshBookingsToDecide();
            await onSaved(endEarly ? t('scheduleForm.absenceEndedEarly')
                : absence.date_from === absence.date_to ? t('scheduleForm.dayResetSaved').replace('{date}', formatScheduleDay(day.date, locale))
                    : t('scheduleForm.absenceCancelled'));
        } catch (cause) {
            if (cause instanceof ScheduleWriteError) setConflicts(cause.conflicts);
            setError(cause instanceof Error ? cause.message : t('scheduleForm.genericError'));
        } finally { setSaving(false); }
    }

    const modes: { key: Mode; label: string }[] = [
        { key: 'work', label: t('scheduleForm.dayModeWork') },
        { key: 'off', label: t('scheduleForm.statusAbsence') },
        ...(day.source === 'day' ? [{ key: 'regular' as const, label: t('scheduleForm.dayModeRegular') }] : []),
    ];
    const canCancel = absence ? absence.date_from >= today : false;
    const canEndEarly = absence ? absence.date_from < today && absence.kind !== 'day_off' : false;

    const footer = <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>{t(absent ? 'scheduleForm.absenceBack' : 'scheduleForm.cancel')}</Button>
        {!absent && <Button type="button" isLoading={saving} disabled={saving}
            onClick={() => void (mode === 'off' ? saveOff(false) : saveHours())}>{t('scheduleForm.saveDay')}</Button>}
    </div>;

    return <Dialog open onClose={() => { if (!saving) onClose(); }} title={title}
        description={staffName ? `${staffName} · ${t('teamSchedule.cardHint')}` : t('teamSchedule.cardHint')} footer={footer}>
        <div className="space-y-4" data-testid="day-card">
            <p className="text-sm text-[var(--text-muted)]">{t('scheduleForm.dayNow')}: <span className="font-medium text-[var(--text-primary)]">{now}</span></p>
            {absent ? <div className="space-y-3" data-testid="day-card-absence">
                {absence === undefined && <p className="text-sm text-[var(--text-muted)]" role="status">{t('teamSchedule.absenceLoading')}</p>}
                {absence === null && <AlertBanner variant="warning" compact message={t('scheduleForm.absenceLoadError')} />}
                {absence && <>
                    {absence.date_from !== absence.date_to && <p className="text-sm text-[var(--text-primary)]">
                        {t('teamSchedule.absencePeriod').replace('{from}', date(absence.date_from)).replace('{to}', date(absence.date_to))}</p>}
                    {absence.reason && <p className="break-words text-sm text-[var(--text-secondary)]">{absence.reason}</p>}
                    {canCancel && <>
                        {absence.date_from !== absence.date_to && <p className="text-sm text-[var(--text-muted)]">
                            {t('teamSchedule.absenceWhole').replace('{from}', date(absence.date_from)).replace('{to}', date(absence.date_to))}</p>}
                        <Button type="button" variant="outline" isLoading={saving} disabled={saving} onClick={() => void undoAbsence(false)}>{t('scheduleForm.dayModeRegular')}</Button>
                    </>}
                    {canEndEarly && (endReview
                        ? <AlertBanner variant="info" compact message={t('scheduleForm.absenceEndEarlyReview')} action={<Button type="button" size="sm" isLoading={saving}
                            disabled={saving} onClick={() => void undoAbsence(true)}>{t('scheduleForm.absenceEndEarlyConfirm')}</Button>} />
                        : <Button type="button" variant="outline" disabled={saving} onClick={() => setEndReview(true)}>{t('scheduleForm.absenceEndEarly')}</Button>)}
                    {!canCancel && !canEndEarly && <p className="text-sm text-[var(--text-muted)]">{t(pickedDayOff ? 'scheduleForm.dayOffWarning' : 'scheduleForm.absenceWarning')}</p>}
                </>}
            </div> : <>
                <fieldset disabled={saving}>
                    <legend className="mb-2 text-sm font-medium text-[var(--text-secondary)]">{t('scheduleForm.dayModeLabel')}</legend>
                    <div className={clsx('grid gap-2', modes.length === 3 ? 'sm:grid-cols-3' : 'grid-cols-2')}>
                        {modes.map(option => <label key={option.key} className={clsx(
                            'flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-md)] border px-3 py-2 text-sm font-medium',
                            mode === option.key
                                ? 'border-[var(--accent-primary)] bg-[color:color-mix(in_srgb,var(--accent-primary)_10%,transparent)] text-[var(--text-primary)]'
                                : 'border-[var(--border-default)] text-[var(--text-secondary)]',
                        )}>
                            <input type="radio" name="schedule-day-mode" value={option.key} checked={mode === option.key}
                                onChange={() => { setMode(option.key); clearMessages(); }} className="accent-[var(--accent-primary)]" />
                            {option.label}
                        </label>)}
                    </div>
                </fieldset>
                {mode === 'work' && <div className="space-y-3">
                    {branches.length > 1 && <Select label={t('scheduleForm.branch')} value={branchId} disabled={saving}
                        onChange={e => setBranchId(e.target.value)}>
                        {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </Select>}
                    {branchClosed && !error
                        ? <div><AlertBanner variant="warning" compact message={t('scheduleForm.branchClosedFix')} /><BranchHoursLink branchId={branchId} /></div>
                        : branchOpen && branchOpen.length > 0 && <p className="text-sm text-[var(--text-muted)]">{t('scheduleForm.branchOpen').replace('{hours}', rangesLabel(branchOpen))}</p>}
                    <DayHoursEditor day={hours} onChange={value => { setHours(value); setError(''); }} name={title} disabled={saving} />
                </div>}
                {mode === 'off' && <div className="space-y-3">
                    <p className="text-sm text-[var(--text-muted)]">{t('teamSchedule.offHint')}</p>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Input type="date" label={t('scheduleForm.absenceTo')} value={offTo} min={day.date} disabled={saving}
                            onChange={e => { setOffTo(e.target.value); clearMessages(); }} />
                        <Input label={t('scheduleForm.absenceReason')} value={reason} maxLength={REASON_MAX} disabled={saving}
                            onChange={e => { setReason(e.target.value); setOverRule(null); }} />
                    </div>
                </div>}
            </>}
            {overRule && <AlertBanner variant="warning" compact message={error} action={<Button type="button" size="sm" variant="outline" disabled={saving}
                onClick={() => void saveOff(overRule.closeWithBookings, true)}>{t('scheduleForm.overRuleConfirm')}</Button>} />}
            {error && !overRule && !conflicts.total && <div><AlertBanner variant="danger" compact message={error} />{branchProblem && <BranchHoursLink branchId={branchId} />}</div>}
            <ConflictList conflicts={conflicts} timezone={timezone} busy={saving}
                onCloseLater={mode === 'off' && !absent && !overRule ? () => void saveOff(true) : undefined} />
        </div>
    </Dialog>;
}

/** The branch page where its opening hours are set. */
export function BranchHoursLink({ branchId }: { branchId: string }) {
    const { t } = useLanguage();
    return <Link href={`/dashboard/branches/${branchId}`} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-[var(--accent-primary)] underline">
        {t('scheduleForm.configureBranch')}
    </Link>;
}
