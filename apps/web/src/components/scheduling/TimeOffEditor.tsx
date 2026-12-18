'use client';

import type { DayOffOccupant } from '@shared-client/dayOff';
import { NO_SCHEDULE_CONFLICTS, readScheduleConflicts } from '@shared-client/scheduleConflicts';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ConflictList } from './ScheduleConflicts';
import { formatScheduleDay } from './scheduleDays';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { refreshBookingsToDecide } from '@/components/dashboard/useBookingsToDecide';
import { Button } from '@/components/ui/Button';
import { occupantLabel, type DayOffT } from '@/lib/dayOff/dayOffView';

// kind: 'day_off' is a day a master picked (or a manager set) through the day-off picks; older answers have no kind.
// ended_early: the rest of an absence that «Выйти раньше» ended yesterday (its cancelled original is not listed).
type TimeOff = { id: string; date_from: string; date_to: string; reason: string | null; created_at: string | null; cancelled_at: string | null; kind?: 'absence' | 'day_off'; ended_early?: boolean };

/** «Выйти раньше» is offered for an absence that began before today and is not over: «Отменить» covers one starting today or later. */
export const canEndEarly = (item: TimeOff, today: string) => !item.cancelled_at && item.kind !== 'day_off' && item.date_from < today && item.date_to >= today;
type OccupiedDay = { date: string; occupants: DayOffOccupant[] };

export default function TimeOffEditor({ staffId, timezone, onChanged }: { staffId: string; timezone?: string; onChanged: () => Promise<unknown> }) {
    const { t, locale } = useLanguage();
    const day = (ymd: string) => formatScheduleDay(ymd, locale);
    const endpoint = `/api/staff/${staffId}/time-off`;
    const [items, setItems] = useState<TimeOff[]>([]);
    const [today, setToday] = useState('');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [reason, setReason] = useState('');
    const [review, setReview] = useState(false);
    const [cancelId, setCancelId] = useState<string | null>(null);
    const [endId, setEndId] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [conflicts, setConflicts] = useState(NO_SCHEDULE_CONFLICTS);
    const [notice, setNotice] = useState('');
    // 409 day_off_occupied: the group already rests on these days; one more confirmation sets the absence over the rule.
    const [occupied, setOccupied] = useState<OccupiedDay[] | null>(null);
    const inFlight = useRef(false);

    const load = useCallback(async () => {
        const response = await fetch(endpoint, { cache: 'no-store' });
        const payload = await response.json();
        if (!response.ok || !payload.ok) throw new Error(payload.message || t('scheduleForm.absenceLoadError'));
        setItems(payload.data.items);
        setToday(payload.data.today);
    }, [endpoint, t]);

    useEffect(() => { void load().catch(cause => setError(cause instanceof Error ? cause.message : t('scheduleForm.absenceLoadError'))); }, [load, t]);

    /** `closeWithBookings`: «Закрыть и решить позже», after the refusal has shown the bookings. */
    async function create(closeWithBookings = false) {
        if (inFlight.current) return;
        setConflicts(NO_SCHEDULE_CONFLICTS);
        if (!from || !to || from < today || to < from ||
            (Date.parse(to) - Date.parse(from)) / 86400000 > 365) {
            setError(t('scheduleForm.absenceInvalid')); return;
        }
        if (!review) { setError(''); setNotice(''); setOccupied(null); setReview(true); return; }
        inFlight.current = true; setBusy(true); setError('');
        try {
            const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ from, to, reason, ...(occupied ? { confirmOverRule: true } : {}), ...(closeWithBookings ? { closeWithBookings: true } : {}) }) });
            const payload = await response.json();
            if (response.status === 409 && payload.error === 'day_off_occupied' && !occupied) {
                setOccupied(Array.isArray(payload.details?.days) ? payload.details.days : []);
                return;
            }
            if (response.status === 409 && payload.error === 'day_off_overlap') {
                const days: string[] = Array.isArray(payload.details?.days) ? payload.details.days : [];
                throw new Error(t('scheduleForm.overlapBody').replace('{dates}', days.map(day).join(', ')));
            }
            if (response.status === 409) setConflicts(readScheduleConflicts(payload));
            if (!response.ok || !payload.ok) throw new Error(payload.message || t('scheduleForm.absenceSaveError'));
            setOccupied(null); setReview(false); setFrom(''); setTo(''); setReason('');
            const left = Number(payload.data?.openBookings) || 0;
            setNotice(left ? t('scheduleForm.closedLater').replace('{count}', String(left)) : t('scheduleForm.absenceCreated'));
            refreshBookingsToDecide();
            await Promise.all([load(), onChanged()]);
        } catch (cause) { setError(cause instanceof Error ? cause.message : t('scheduleForm.absenceSaveError')); }
        finally { inFlight.current = false; setBusy(false); }
    }

    async function cancel() {
        if (!cancelId || inFlight.current) return;
        inFlight.current = true; setBusy(true); setError(''); setConflicts(NO_SCHEDULE_CONFLICTS);
        try {
            const response = await fetch(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: cancelId }) });
            const payload = await response.json();
            if (!response.ok || !payload.ok) throw new Error(payload.message || t('scheduleForm.absenceSaveError'));
            setCancelId(null); setNotice(t('scheduleForm.absenceCancelled'));
            refreshBookingsToDecide();
            await Promise.all([load(), onChanged()]);
        } catch (cause) { setError(cause instanceof Error ? cause.message : t('scheduleForm.absenceSaveError')); }
        finally { inFlight.current = false; setBusy(false); }
    }

    /** «Выйти раньше»: the absence ends yesterday, the master works from today (PATCH {id, endEarly}). */
    async function endEarly() {
        if (!endId || inFlight.current) return;
        inFlight.current = true; setBusy(true); setError(''); setConflicts(NO_SCHEDULE_CONFLICTS);
        try {
            const response = await fetch(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: endId, endEarly: true }) });
            const payload = await response.json();
            if (response.status === 409) setConflicts(readScheduleConflicts(payload));
            if (!response.ok || !payload.ok) throw new Error(payload.message || t('scheduleForm.absenceSaveError'));
            setEndId(null); setNotice(t('scheduleForm.absenceEndedEarly'));
            refreshBookingsToDecide();
            await Promise.all([load(), onChanged()]);
        } catch (cause) { setError(cause instanceof Error ? cause.message : t('scheduleForm.absenceSaveError')); }
        finally { inFlight.current = false; setBusy(false); }
    }

    return <section className="space-y-4">
        <h3 className="font-semibold text-[var(--text-primary)]">{t('scheduleForm.absenceTitle')}</h3>
        <p className="text-sm text-[var(--text-muted)]">{t('scheduleForm.absenceHint')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">{t('scheduleForm.absenceFrom')}<input className="rounded-lg border border-slate-500/40 bg-transparent p-2" type="date" min={today} value={from} disabled={busy} onChange={e => { setFrom(e.target.value); setReview(false); setOccupied(null); setConflicts(NO_SCHEDULE_CONFLICTS); setError(''); }} /></label>
            <label className="flex flex-col gap-1">{t('scheduleForm.absenceTo')}<input className="rounded-lg border border-slate-500/40 bg-transparent p-2" type="date" min={from || today} value={to} disabled={busy} onChange={e => { setTo(e.target.value); setReview(false); setOccupied(null); setConflicts(NO_SCHEDULE_CONFLICTS); setError(''); }} /></label>
        </div>
        <label className="flex flex-col gap-1">{t('scheduleForm.absenceReason')}<input className="rounded-lg border border-slate-500/40 bg-transparent p-2" maxLength={240} value={reason} disabled={busy} onChange={e => { setReason(e.target.value); setReview(false); setOccupied(null); }} /></label>
        {review && <div className="rounded-xl bg-indigo-500/10 p-3" role="status">{t('scheduleForm.absenceReview')} {day(from)} — {day(to)}. {t('scheduleForm.conflictHint')}{to > from ? ` ${t('scheduleForm.absenceStartedHint')}` : ''}</div>}
        {occupied && <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3" role="alert" data-testid="absence-over-rule">
            <p className="font-semibold">{t('scheduleForm.overRuleTitle')}</p>
            <p className="text-sm">{t('scheduleForm.overRuleBody')}</p>
            <ul className="space-y-1 text-sm">{occupied.map(entry => <li key={entry.date}>{day(entry.date)}: {entry.occupants.map(occupant => occupantLabel(occupant, t as DayOffT, true)).join(', ')}</li>)}</ul>
        </div>}
        <div className="flex flex-wrap gap-3">
            <Button type="button" variant="secondary" disabled={busy || !today} onClick={() => void create()}>{occupied ? t('scheduleForm.overRuleConfirm') : review ? t('scheduleForm.absenceConfirm') : t('scheduleForm.absenceReviewButton')}</Button>
            {review && <button type="button" disabled={busy} className="underline" onClick={() => { setReview(false); setOccupied(null); }}>{t('scheduleForm.absenceBack')}</button>}
        </div>
        <ConflictList conflicts={conflicts} timezone={timezone} busy={busy} onCloseLater={review ? () => void create(true) : undefined} message={error} />
        {error && !conflicts.total && <p role="alert" className="text-rose-400">{error} <button type="button" className="underline" onClick={() => void load().then(() => setError('')).catch(() => {})}>{t('scheduleForm.retry')}</button></p>}
        {notice && <p role="status" className="text-emerald-400">{notice}</p>}
        <h4 className="font-semibold text-[var(--text-primary)]">{t('scheduleForm.absenceHistory')}</h4>
        {items.length === 0 ? <p className="text-sm text-[var(--text-muted)]">{t('scheduleForm.absenceEmpty')}</p> : <ul className="space-y-2">{items.map(item => <li key={item.id} className="rounded-xl border border-slate-500/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><span>{day(item.date_from)} — {day(item.date_to)} <span className="ml-1 rounded-md bg-slate-500/15 px-2 py-0.5 text-xs" data-kind={item.kind ?? 'absence'}>{item.kind === 'day_off' ? t('scheduleForm.kindDayOff') : t('scheduleForm.absence')}</span></span><span className="text-sm text-[var(--text-muted)]">{item.cancelled_at ? t('scheduleForm.absenceCancelledState') : item.ended_early ? t('scheduleForm.absenceEndedEarlyState') : t('scheduleForm.absenceActive')}</span></div>
            {item.reason && <p className="text-sm text-[var(--text-muted)]">{item.reason}</p>}
            {!item.cancelled_at && item.date_from >= today && <div className="mt-2">
                {cancelId === item.id ? <div className="space-x-3"><span>{t('scheduleForm.absenceCancelReview')}</span><button type="button" disabled={busy} className="text-rose-400 underline" onClick={() => void cancel()}>{t('scheduleForm.absenceCancelConfirm')}</button><button type="button" disabled={busy} className="underline" onClick={() => setCancelId(null)}>{t('scheduleForm.absenceBack')}</button></div>
                    : <button type="button" disabled={busy} className="text-indigo-400 underline" onClick={() => setCancelId(item.id)}>{t('scheduleForm.absenceCancel')}</button>}
            </div>}
            {canEndEarly(item, today) && <div className="mt-2" data-testid="absence-end-early">
                {endId === item.id ? <div className="space-x-3"><span>{t('scheduleForm.absenceEndEarlyReview')}</span><button type="button" disabled={busy} className="text-indigo-400 underline" onClick={() => void endEarly()}>{t('scheduleForm.absenceEndEarlyConfirm')}</button><button type="button" disabled={busy} className="underline" onClick={() => setEndId(null)}>{t('scheduleForm.absenceBack')}</button></div>
                    : <button type="button" disabled={busy} className="text-indigo-400 underline" onClick={() => setEndId(item.id)}>{t('scheduleForm.absenceEndEarly')}</button>}
            </div>}
        </li>)}</ul>}
    </section>;
}
