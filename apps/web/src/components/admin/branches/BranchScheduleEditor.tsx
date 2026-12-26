'use client';

import { NO_SCHEDULE_CONFLICTS, readScheduleConflicts } from '@shared-client/scheduleConflicts';
import { asSimpleHours, dayToRepeat, DEFAULT_SIMPLE_HOURS, repeatDay, simpleHoursProblem, simpleWeek, type SimpleHours } from '@shared-client/weekHours';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ConflictList } from '@/components/scheduling/ScheduleConflicts';
import { SimpleHoursFields } from '@/components/scheduling/SimpleHoursFields';
import { TimeRangesEditor } from '@/components/scheduling/TimeRangesEditor';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { formatBookingWeekday } from '@/lib/bookingCalendarDate';
import { pagesChanged } from '@/lib/pagesChanged';
import { validateScheduleDay, type ScheduleDay, type TimeRange } from '@/lib/scheduling/model';

type Row = ScheduleDay & { day_of_week: number };
type Props = {
    bizId: string; branchId: string;
    initialSchedule?: Array<{ day_of_week: number; intervals?: ScheduleDay['intervals']; breaks?: ScheduleDay['breaks'] }>;
    apiBase?: string;
};

const isFilled = (day: ScheduleDay): boolean => {
    try { validateScheduleDay(day); return true; } catch { return false; }
};

/** The keyboard and a screen reader stay where the pressed button was. */
const focusHere = (node: HTMLElement | null) => { node?.focus(); };

const LUNCH: TimeRange = { start: '13:00', end: '14:00' };
const linkClass = 'min-h-11 text-left text-sm font-semibold text-[var(--accent-text)] hover:underline';

/**
 * The opening hours of a branch. While its open days are alike they are one time and the days it is for; days of their own and breaks
 * are one press away. A branch without hours gets the usual ones to start with and is told that they are not saved yet.
 */
export function BranchScheduleEditor({ bizId, branchId, initialSchedule = [], apiBase }: Props) {
    const { t, locale } = useLanguage();
    const [days, setDays] = useState<Row[]>(() => [1, 2, 3, 4, 5, 6, 0].map(day => {
        const saved = initialSchedule.find(row => row.day_of_week === day);
        return { day_of_week: day, intervals: saved?.intervals?.map(r => ({ ...r })) ?? [],
            breaks: saved?.breaks?.map(r => ({ ...r })) ?? [] };
    }));
    const [isSet, setIsSet] = useState(() => days.some(day => day.intervals.length > 0));
    /** null: every day has hours of its own. */
    const [simple, setSimple] = useState<SimpleHours | null>(() => (isSet ? asSimpleHours(days) : DEFAULT_SIMPLE_HOURS));
    const [problem, setProblem] = useState<'time' | 'days' | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [conflicts, setConflicts] = useState(NO_SCHEDULE_CONFLICTS);
    const [success, setSuccess] = useState(false);
    /** The day whose hours were just given to the others. */
    const [repeated, setRepeated] = useState<number | null>(null);

    const repeatable = dayToRepeat(days);
    /** What a closed day starts with: the hours of the first open one, else the usual ones. */
    const usual = days.find(day => day.intervals.length > 0 && isFilled(day))?.intervals[0] ?? DEFAULT_SIMPLE_HOURS;

    function change(index: number, value: ScheduleDay) {
        edit(previous => previous.map((day, i) => i === index ? { ...day, ...value } : day));
    }

    function edit(next: (previous: Row[]) => Row[]) {
        setDays(next);
        touched();
    }

    function touched() {
        setSuccess(false); setError(''); setProblem(null); setConflicts(NO_SCHEDULE_CONFLICTS); setRepeated(null);
    }

    async function save() {
        setError(''); setSuccess(false); setConflicts(NO_SCHEDULE_CONFLICTS);
        const wrong = simple && simpleHoursProblem(simple);
        setProblem(wrong);
        if (wrong) return;
        const week = simple ? simpleWeek(simple) : days;
        try { week.forEach(validateScheduleDay); }
        catch { setError(t('scheduling.invalid')); return; }
        setSaving(true);
        try {
            const path = apiBase ? `${apiBase}/${encodeURIComponent(branchId)}/schedule`
                : `/admin/api/businesses/${bizId}/branches/${branchId}/schedule`;
            const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' },
                credentials: 'include', body: JSON.stringify({ schedule: week }) });
            const payload = await response.json();
            if (response.status === 409) setConflicts(readScheduleConflicts(payload));
            if (!response.ok || !payload.ok) throw new Error(payload.message || payload.error || t('branches.schedule.error.server'));
            setSuccess(true); setRepeated(null); setIsSet(week.some(day => day.intervals.length > 0));
            pagesChanged();
        } catch (cause) { setError(cause instanceof Error ? cause.message : t('branches.schedule.error.server')); }
        finally { setSaving(false); }
    }

    return <form className="space-y-5" onSubmit={e => { e.preventDefault(); void save(); }}>
        <div>
            <h3 className="text-lg font-semibold">{t('branches.schedule.title')}</h3>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">{t('scheduling.branchHint')}</p>
        </div>
        {!isSet && <AlertBanner variant="warning" compact message={t('branches.schedule.notSet')} />}
        {simple ? <>
            <SimpleHoursFields value={simple} disabled={saving} problem={problem} change={value => { setSimple(value); touched(); }} />
            <button type="button" className={linkClass} disabled={saving}
                onClick={() => { edit(() => simpleWeek(simple)); setSimple(null); }}>{t('scheduling.simple.perDay')}</button>
        </> : <>
        {asSimpleHours(days) && <button type="button" className={linkClass} disabled={saving}
            onClick={() => { setSimple(asSimpleHours(days)); touched(); }}>{t('scheduling.simple.same')}</button>}
        <fieldset disabled={saving} className="grid min-w-0 gap-4 lg:grid-cols-2 disabled:opacity-60">
            {days.map((day, index) => {
                const label = formatBookingWeekday(new Date(Date.UTC(2026, 0, 4 + day.day_of_week)), 'UTC', locale);
                return <section key={day.day_of_week} aria-label={label} className="min-w-0 space-y-4 rounded-xl border border-slate-500/30 p-3 sm:p-4">
                    <h4 className="font-semibold capitalize">{label}{!day.intervals.length && ` — ${t('scheduling.closed')}`}</h4>
                    <TimeRangesEditor label={t('scheduling.work')} ranges={day.intervals}
                        add={t(day.intervals.length ? 'scheduleForm.addInterval' : 'scheduling.setHours')}
                        suggest={day.intervals.length ? null : { start: usual.start, end: usual.end }}
                        change={intervals => change(index, { ...day, intervals, breaks: intervals.length ? day.breaks : [] })} />
                    {day.intervals.length > 0 && <TimeRangesEditor label={t('scheduling.breaks')} ranges={day.breaks}
                        add={t('scheduleForm.addBreak')}
                        suggest={!day.breaks.length && day.intervals.some(work => work.start <= LUNCH.start && work.end >= LUNCH.end) ? LUNCH : null}
                        change={breaks => change(index, { ...day, breaks })} />}
                    {index === repeatable && isFilled(day) && <button type="button" data-testid="repeat-hours"
                        className={linkClass}
                        onClick={() => { edit(previous => repeatDay(previous, index)); setRepeated(index); }}>{t('scheduling.repeatEveryDay')}</button>}
                    {index === repeated && <p ref={focusHere} tabIndex={-1} role="status" data-testid="hours-repeated"
                        className="text-sm text-[var(--text-secondary)] focus:outline-none">{t('scheduling.repeatedEveryDay')}</p>}
                </section>;
            })}
        </fieldset>
        </>}
        {error && !conflicts.total && <AlertBanner variant="danger" message={error} />}
        <ConflictList conflicts={conflicts} message={error} withStaff />
        {success && <AlertBanner variant="success" message={t('branches.schedule.success')} />}
        <Button type="submit" disabled={saving} isLoading={saving}>{t('branches.schedule.saveButton')}</Button>
    </form>;
}
