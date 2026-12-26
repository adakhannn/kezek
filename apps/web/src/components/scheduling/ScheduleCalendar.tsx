'use client';

import { closedDayText, readClosedDay } from '@shared-client/branchClosures';
import { clsx } from 'clsx';
import { useCallback, useEffect, useRef, useState } from 'react';

import { addDaysYmd, formatScheduleDay } from './scheduleDays';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import type { EffectiveDay, ScheduleSnapshot } from '@/lib/scheduling/model';
import { staffSelectionHeaders } from '@/lib/staffSelection';

/** `staffId`: the staff cabinet's card on screen, sent with the request (ARCH-02). */
export function useScheduleSnapshot(endpoint: string, staffId?: string | null) {
    const { t } = useLanguage();
    const [from, showPeriod] = useState('');
    const sequence = useRef(0);
    const [snapshot, setSnapshot] = useState<ScheduleSnapshot | null>(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);
    const refresh = useCallback(async (signal?: AbortSignal) => {
        const requestId = ++sequence.current;
        setLoading(true); setError('');
        try {
            const path = from ? `${endpoint}${endpoint.includes('?') ? '&' : '?'}from=${encodeURIComponent(from)}` : endpoint;
            const response = await fetch(path, { cache: 'no-store', signal, headers: staffSelectionHeaders(staffId) });
            const payload = await response.json();
            if (!response.ok || !payload.ok) throw new Error(payload.message || t('scheduleForm.loadError', "Не удалось загрузить график."));
            if (!signal?.aborted && requestId === sequence.current) setSnapshot(payload.data);
        } catch (cause) {
            if (!signal?.aborted && requestId === sequence.current) setError(cause instanceof Error ? cause.message : t('scheduleForm.loadError', "Не удалось загрузить график."));
        } finally { if (!signal?.aborted && requestId === sequence.current) setLoading(false); }
    }, [endpoint, from, staffId, t]);
    useEffect(() => {
        const controller = new AbortController(); void refresh(controller.signal);
        return () => controller.abort();
    }, [refresh]);
    return { snapshot, error, loading, refresh, showPeriod };
}

/** The employee's own read-only schedule (staff cabinet). */
export default function ScheduleCalendar({ endpoint, branches, staffId }: { endpoint: string; branches: { id: string; name: string }[]; staffId?: string | null }) {
    const { t } = useLanguage();
    const { snapshot, error, loading, refresh, showPeriod } = useScheduleSnapshot(endpoint, staffId);
    if (loading && !snapshot) return <ScheduleDaysSkeleton />;
    if (error && !snapshot) return <AlertBanner variant="danger" message={error}
        action={<Button type="button" size="sm" variant="outline" onClick={() => void refresh()}>{t('scheduleForm.retry', "Повторить")}</Button>} />;
    if (!snapshot) return null;
    return <div className="space-y-4"><SchedulePeriodNav snapshot={snapshot} change={showPeriod} disabled={loading} />
        <ScheduleDays snapshot={snapshot} branches={branches} /></div>;
}

export function ScheduleDaysSkeleton() {
    return <div role="status" aria-busy="true" className="space-y-2">
        {Array.from({ length: 7 }, (_, index) => <Skeleton key={index} className="h-14 w-full" />)}
    </div>;
}

export function SchedulePeriodNav({ snapshot, change, disabled = false }: {
    snapshot: ScheduleSnapshot; change: (from: string) => void; disabled?: boolean;
}) {
    const { t } = useLanguage();
    const start = snapshot.days[0]?.date || snapshot.today;
    return <nav className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" disabled={disabled} onClick={() => change(addDaysYmd(start, -14))}>{t('scheduling.previous')}</Button>
        <Button type="button" variant="outline" disabled={disabled || start === snapshot.today} onClick={() => change(snapshot.today)}>{t('scheduling.today')}</Button>
        <Button type="button" variant="outline" disabled={disabled} onClick={() => change(addDaysYmd(start, 14))}>{t('scheduling.next')}</Button>
    </nav>;
}

/**
 * The resolved schedule of the shown days, one row per day. With `onEdit` (the manager's page) a
 * row of today or later opens that day; without it (the employee) the list is read-only.
 */
export function ScheduleDays({ snapshot, branches, homeBranchId, onEdit, announceEmpty = true }: {
    snapshot: ScheduleSnapshot;
    branches: { id: string; name: string }[];
    homeBranchId?: string;
    onEdit?: (day: EffectiveDay) => void;
    /** False where the page itself says above the list that there is no schedule. */
    announceEmpty?: boolean;
}) {
    const { t, locale } = useLanguage();
    const allEmpty = snapshot.days.length > 0 && snapshot.days.every(day => day.source === 'unconfigured');
    const tomorrow = addDaysYmd(snapshot.today, 1);
    const branchName = (id: string | null) => branches.find(b => b.id === id)?.name || t('scheduleForm.branchUnavailable', "Филиал недоступен");
    return <div className="space-y-3">
        {allEmpty && announceEmpty && (onEdit
            ? <AlertBanner variant="info" title={t('scheduleForm.emptyOwnerTitle')} message={t('scheduleForm.emptyOwnerHint')} />
            : <AlertBanner variant="info" title={t('scheduleForm.emptyTitle', "График не задан")} message={t('scheduleForm.emptyHint', "Руководитель назначит рабочие часы. До этого запись клиентов недоступна.")} />)}
        <Card padding="none" className="divide-y divide-[var(--border-subtle)] overflow-hidden">
            {snapshot.days.map(day => {
                // The day under a closure keeps its plan: changing it from the empty hours would lose it.
                const closed = day.branch_closed ? readClosedDay({ until: day.branch_closed_until ?? day.date, note: day.branch_closed_note }) : null;
                const editable = Boolean(onEdit) && day.date >= snapshot.today && !closed;
                const label = formatScheduleDay(day.date, locale);
                const relative = day.date === snapshot.today ? t('scheduling.today') : day.date === tomorrow ? t('scheduleForm.tomorrow') : '';
                const showBranch = day.intervals.length > 0 && (homeBranchId ? day.branch_id !== homeBranchId : branches.length > 1);
                const body = <>
                    <div className="w-28 shrink-0 sm:w-48">
                        <p className={clsx('font-medium text-[var(--text-primary)]', day.date < snapshot.today && 'text-[var(--text-muted)]')}>{label}</p>
                        {relative && <p className="text-xs font-semibold text-[var(--accent-primary)]">{relative}</p>}
                    </div>
                    <div className="min-w-0 flex-1">
                        {day.source === 'absence'
                            ? day.time_off_kind === 'day_off'
                                ? <p className="text-[var(--text-secondary)]">{t('scheduling.off', 'Выходной')}</p>
                                : <Badge variant="warning">{t('scheduleForm.statusAbsence')}</Badge>
                            : closed ? <>
                                <Badge variant="warning">{t('branchClosed.short')}</Badge>
                                {closed.until > day.date && <p className="mt-1 text-sm text-[var(--text-secondary)]">{closedDayText(closed, day.date, snapshot.today, locale, t)}</p>}
                                {closed.note && <p className="mt-1 break-words text-sm text-[var(--text-secondary)]">{closed.note}</p>}
                            </>
                            : day.intervals.length
                                ? <>
                                    <p className="font-semibold text-[var(--text-primary)]">{day.intervals.map((r, i) => <span key={i} className="mr-2 inline-block whitespace-nowrap">{r.start}–{r.end}</span>)}</p>
                                    {day.breaks.length > 0 && <p className="text-sm text-[var(--text-muted)]">{t('scheduleForm.breakLabel')}: {day.breaks.map((r, i) => <span key={i} className="mr-2 inline-block whitespace-nowrap">{r.start}–{r.end}</span>)}</p>}
                                </>
                                : day.source === 'unconfigured'
                                    ? <p className="text-[var(--text-muted)]">{t('scheduleForm.statusUnset')}</p>
                                    : <p className="text-[var(--text-secondary)]">{t('scheduling.off', 'Выходной')}</p>}
                        {(showBranch || day.source === 'day') && !closed && <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-[var(--text-muted)]">
                            {showBranch && <span>{branchName(day.branch_id)}</span>}
                            {day.source === 'day' && <span>{t('scheduleForm.changedForDay')}</span>}
                        </p>}
                    </div>
                </>;
                return editable
                    ? <button key={day.date} type="button" onClick={() => onEdit?.(day)}
                        aria-label={`${t('scheduleForm.editDay')}: ${label}`}
                        className="flex min-h-[56px] w-full items-center gap-x-3 px-4 py-3 sm:gap-x-4 text-left transition-colors hover:bg-[var(--surface-emphasis)] focus-visible:bg-[var(--surface-emphasis)] focus-visible:outline-none">
                        {body}
                        <span aria-hidden="true" className="shrink-0 text-sm font-medium text-[var(--accent-primary)]"><span className="hidden sm:inline">{t('scheduleForm.editDay')} </span>›</span>
                    </button>
                    : <div key={day.date} className="flex min-h-[56px] items-center gap-x-3 px-4 py-3 sm:gap-x-4">{body}</div>;
            })}
        </Card>
    </div>;
}
