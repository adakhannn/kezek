'use client';

import { NO_SCHEDULE_CONFLICTS } from '@shared-client/scheduleConflicts';
import { clsx } from 'clsx';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { DayHoursEditor } from './DayHoursEditor';
import { ConflictList } from './ScheduleConflicts';
import { closeDayLater, postSchedule, ScheduleWriteError } from './scheduleApi';
import { branchFit, branchHoursOn, cloneDay, dayTimesFilled, formatScheduleDay, isoWeekday, rangesLabel, type BranchHoursRow } from './scheduleDays';
import { useBranchHours } from './useBranchHours';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { refreshBookingsToDecide } from '@/components/dashboard/useBookingsToDecide';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Select } from '@/components/ui/Select';
import { validateScheduleDay, type EffectiveDay, type ScheduleDay } from '@/lib/scheduling/model';

type Mode = 'work' | 'off' | 'regular';

/**
 * Changes one date only: working hours, a day off, or back to the regular week. Saving here is the
 * confirmation (one click); a refusal keeps the dialog open with the reason.
 */
export function DayEditDialog({ day, endpoint, timeOffEndpoint, revision, timezone, branches, homeBranchId, onClose, onSaved }: {
    day: EffectiveDay | null;
    endpoint: string;
    /** Where a day is closed over its bookings; absent, the dialog offers only to deal with them. */
    timeOffEndpoint?: string;
    revision: number;
    timezone: string;
    branches: { id: string; name: string }[];
    homeBranchId: string;
    onClose: () => void;
    onSaved: (message: string) => Promise<void> | void;
}) {
    const { t, locale } = useLanguage();
    const loadBranchHours = useBranchHours();
    const [mode, setMode] = useState<Mode>('work');
    const [hours, setHours] = useState<ScheduleDay>({ intervals: [{ start: '', end: '' }], breaks: [] });
    const [branchId, setBranchId] = useState(homeBranchId);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [conflicts, setConflicts] = useState(NO_SCHEDULE_CONFLICTS);
    const [branchRows, setBranchRows] = useState<BranchHoursRow[] | null>(null);
    const [branchProblem, setBranchProblem] = useState(false);
    // «Закрыть и решить позже» met the rule of the day-off picks (409 day_off_occupied): one more press sets it over the rule.
    const [overRule, setOverRule] = useState(false);

    useEffect(() => {
        if (!day) return;
        const works = day.intervals.length > 0;
        setMode(works || day.source === 'unconfigured' || day.source === 'absence' ? 'work' : 'off');
        setHours(works ? cloneDay(day) : { intervals: [{ start: '', end: '' }], breaks: [] });
        setBranchId(day.branch_id && branches.some(b => b.id === day.branch_id) ? day.branch_id : homeBranchId);
        setError(''); setConflicts(NO_SCHEDULE_CONFLICTS); setSaving(false); setBranchProblem(false); setOverRule(false);
    }, [day, branches, homeBranchId]);

    useEffect(() => {
        if (!day || !branchId) return;
        let active = true;
        setBranchRows(null);
        loadBranchHours(branchId).then(rows => { if (active) setBranchRows(rows); })
            .catch(() => { /* Unknown branch hours: the server still checks them on save. */ });
        return () => { active = false; };
    }, [day, branchId, loadBranchHours]);

    if (!day) return null;
    const title = formatScheduleDay(day.date, locale, 'long');
    const weekday = isoWeekday(day.date);
    const branchOpen = branchRows ? branchHoursOn(branchRows, weekday) : null;
    const branchClosed = branchOpen !== null && branchOpen.length === 0;
    const pickedDayOff = day.source === 'absence' && day.time_off_kind === 'day_off';
    const now = day.source === 'absence' ? t(pickedDayOff ? 'scheduling.off' : 'scheduleForm.statusAbsence')
        : day.intervals.length ? rangesLabel(day.intervals)
            : day.source === 'unconfigured' ? t('scheduleForm.statusUnset') : t('scheduling.off');

    async function save() {
        if (!day) return;
        setError(''); setConflicts(NO_SCHEDULE_CONFLICTS); setBranchProblem(false); setOverRule(false);
        let body: unknown;
        if (mode === 'regular') {
            body = { action: 'reset-day', from: day.date, expectedRevision: revision };
        } else {
            const value = mode === 'off' ? { intervals: [], breaks: [] } : hours;
            if (mode === 'work') {
                if (!value.intervals.length || !dayTimesFilled(value)) { setError(t('scheduleForm.timesRequired')); return; }
                try { validateScheduleDay(value); } catch { setError(t('scheduling.invalid')); return; }
                const fit = branchRows ? branchFit(branchRows, weekday, value) : 'ok';
                if (fit !== 'ok') {
                    setBranchProblem(true);
                    setError(fit === 'closed' ? t('scheduleForm.branchClosedFix')
                        : t('scheduleForm.outsideBranch').replace('{hours}', rangesLabel(branchOpen ?? [])));
                    return;
                }
            }
            body = { kind: 'day', from: day.date, branchId, expectedRevision: revision, days: { day: value } };
        }
        setSaving(true);
        try {
            await postSchedule(endpoint, body, t('scheduleForm.saveError'));
            const date = formatScheduleDay(day.date, locale);
            await onSaved(t(mode === 'regular' ? 'scheduleForm.dayResetSaved' : mode === 'off' ? 'scheduleForm.dayOffSaved' : 'scheduleForm.daySaved').replace('{date}', date));
        } catch (cause) {
            if (cause instanceof ScheduleWriteError) {
                setConflicts(cause.conflicts);
                setBranchProblem(cause.code === 'SCHEDULE_OUTSIDE_BRANCH_HOURS');
                setError(cause.code === 'SCHEDULE_WEEK_REQUIRED' ? t('scheduleForm.weekRequired')
                    : cause.code === 'SCHEDULE_OUTSIDE_BRANCH_HOURS' ? t('scheduleForm.serverOutsideBranch') : cause.message);
            } else setError(t('scheduleForm.genericError'));
        } finally { setSaving(false); }
    }

    /** The day closes as an absence of one day: the bookings stay and wait in «Нужно решить». */
    async function closeLater() {
        if (!day || !timeOffEndpoint) return;
        setSaving(true); setError('');
        try {
            const left = await closeDayLater(timeOffEndpoint, day.date, overRule, t('scheduleForm.saveError'));
            refreshBookingsToDecide();
            await onSaved(left ? t('scheduleForm.closedLater').replace('{count}', String(left))
                : t('scheduleForm.dayOffSaved').replace('{date}', formatScheduleDay(day.date, locale)));
        } catch (cause) {
            const occupied = cause instanceof ScheduleWriteError && cause.code === 'day_off_occupied';
            setOverRule(occupied);
            if (!occupied) setConflicts(NO_SCHEDULE_CONFLICTS);
            setError(cause instanceof ScheduleWriteError ? cause.message : t('scheduleForm.genericError'));
        } finally { setSaving(false); }
    }

    const modes: { key: Mode; label: string }[] = [
        { key: 'work', label: t('scheduleForm.dayModeWork') },
        { key: 'off', label: t('scheduling.off') },
        ...(day.source === 'day' ? [{ key: 'regular' as const, label: t('scheduleForm.dayModeRegular') }] : []),
    ];

    return <Dialog open onClose={() => { if (!saving) onClose(); }} title={title} description={t('scheduleForm.dayDialogHint')}
        footer={<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>{t('scheduleForm.cancel')}</Button>
            <Button type="button" isLoading={saving} disabled={saving} onClick={() => void save()}>{t('scheduleForm.saveDay')}</Button>
        </div>}>
        <div className="space-y-4">
            <p className="text-sm text-[var(--text-muted)]">{t('scheduleForm.dayNow')}: <span className="font-medium text-[var(--text-primary)]">{now}</span></p>
            {day.source === 'absence' && <AlertBanner variant="warning" compact message={t(pickedDayOff ? 'scheduleForm.dayOffWarning' : 'scheduleForm.absenceWarning')} />}
            <fieldset disabled={saving}>
                <legend className="mb-2 text-sm font-medium text-[var(--text-secondary)]">{t('scheduleForm.dayModeLabel')}</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                    {modes.map(option => <label key={option.key} className={clsx(
                        'flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-md)] border px-3 py-2 text-sm font-medium',
                        mode === option.key
                            ? 'border-[var(--accent-primary)] bg-[color:color-mix(in_srgb,var(--accent-primary)_10%,transparent)] text-[var(--text-primary)]'
                            : 'border-[var(--border-default)] text-[var(--text-secondary)]',
                    )}>
                        <input type="radio" name="schedule-day-mode" value={option.key} checked={mode === option.key}
                            onChange={() => { setMode(option.key); setError(''); setConflicts(NO_SCHEDULE_CONFLICTS); setOverRule(false); }} className="accent-[var(--accent-primary)]" />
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
            {overRule && <AlertBanner variant="warning" compact message={error} action={<Button type="button" size="sm" variant="outline" disabled={saving}
                onClick={() => void closeLater()}>{t('scheduleForm.overRuleConfirm')}</Button>} />}
            {error && !overRule && !conflicts.total && <div><AlertBanner variant="danger" compact message={error} />{branchProblem && <BranchHoursLink branchId={branchId} />}</div>}
            <ConflictList conflicts={conflicts} timezone={timezone} busy={saving}
                onCloseLater={mode === 'off' && timeOffEndpoint && day.source !== 'absence' && !overRule ? () => void closeLater() : undefined} />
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
