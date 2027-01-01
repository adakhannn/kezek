'use client';

import {
    cellsToDecide, readTeamWeek, shiftTeamWeek, teamCellKey, teamCellState, teamDayEditable, teamDaySpan,
    type TeamCellState, type TeamDay, type TeamMember, type TeamWeek,
} from '@shared-client/teamWeek';
import { clsx } from 'clsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { DayEditDialog } from './DayEditDialog';
import { TimeOffRequestsPanel } from './TimeOffRequestsPanel';
import { formatIsoWeekdayShort, formatScheduleDate, formatScheduleDay, isoWeekday, rangesLabel } from './scheduleDays';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { BranchClosuresPanel } from '@/app/dashboard/branches/BranchClosuresPanel';
import { BookingsToDecideList } from '@/components/dashboard/BookingsToDecidePanel';
import { useBookingsToDecide } from '@/components/dashboard/useBookingsToDecide';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { Skeleton } from '@/components/ui/Skeleton';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';

const ENDPOINT = '/api/dashboard/schedule/week';

const CELL: Record<TeamCellState, string> = {
    works: 'bg-[color:color-mix(in_srgb,var(--accent-primary)_12%,transparent)] text-[var(--text-primary)]',
    off: 'text-[var(--text-muted)]',
    not_working: 'bg-[var(--status-warning-soft)] text-[var(--status-warning)]',
    closed: 'bg-[var(--surface-raised)] text-[var(--text-muted)]',
    unset: 'text-[var(--text-muted)]',
};

/** The week of the team, a week at a time. */
function useTeamWeek() {
    const { t } = useLanguage();
    const [from, setFrom] = useState('');
    const [week, setWeek] = useState<TeamWeek | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const sequence = useRef(0);
    const load = useCallback(async () => {
        const id = ++sequence.current;
        setLoading(true); setError('');
        try {
            const response = await fetch(from ? `${ENDPOINT}?from=${encodeURIComponent(from)}` : ENDPOINT, { cache: 'no-store' });
            const payload = await response.json().catch(() => ({})) as { ok?: boolean; data?: unknown; message?: string };
            const read = response.ok && payload.ok ? readTeamWeek(payload.data) : null;
            if (!read) throw new Error(payload.message || t('scheduleForm.loadError'));
            if (id === sequence.current) setWeek(read);
        } catch (cause) {
            if (id === sequence.current) setError(cause instanceof Error ? cause.message : t('scheduleForm.loadError'));
        } finally { if (id === sequence.current) setLoading(false); }
    }, [from, t]);
    useEffect(() => { void load(); }, [load]);
    return { week, loading, error, load, setFrom };
}

/**
 * «График» (docs/design/SCHEDULE_SIMPLIFICATION.md, screen 1): the red «Нужно решить» block, the week of the team (a row per
 * master, seven days that fit 375 px), the day card on a tap, «Задать график» for a master without one, «Настройки выходных» when
 * the picks are on, and «Закрыть филиал на даты». «Просьбы о выходном» of the masters stand right under «Нужно решить» (step 9). The master's name opens the master's page: the regular schedule and absences.
 */
export default function TeamSchedule({ bizId }: { bizId: string }) {
    const { t, locale } = useLanguage();
    const toast = useToast();
    const { week, loading, error, load, setFrom } = useTeamWeek();
    const toDecide = useBookingsToDecide(bizId);
    const [editing, setEditing] = useState<{ member: TeamMember; day: TeamDay } | null>(null);
    const outlined = useMemo(() => cellsToDecide(toDecide.bookings, week?.timezone ?? 'Asia/Bishkek'), [toDecide.bookings, week?.timezone]);

    async function saved(message: string) {
        setEditing(null);
        toast.showSuccess(message);
        await load();
    }

    const status = (day: TeamDay) => {
        const state = teamCellState(day);
        return state === 'works' ? rangesLabel(day.intervals) : t(state === 'off' ? 'scheduling.off' : state === 'not_working' ? 'scheduleForm.statusAbsence'
            : state === 'closed' ? 'branchClosed.short' : 'scheduleForm.statusUnset');
    };

    const retry = <Button type="button" size="sm" variant="outline" onClick={() => void load()}>{t('scheduleForm.retry')}</Button>;
    const thisWeek = week ? week.today >= week.from && week.today <= week.to : true;

    return <div className="space-y-6">
        <BookingsToDecideList list={toDecide} timeZone={week?.timezone} />
        <TimeOffRequestsPanel timezone={week?.timezone} onChanged={() => void load()} notify={(message) => toast.showSuccess(message)} />

        <section className="space-y-3" aria-labelledby="team-week-title">
            <h2 id="team-week-title" className="sr-only">{t('teamSchedule.title')}</h2>
            <nav className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" disabled={loading || !week} aria-label={t('teamSchedule.prevWeek')}
                    onClick={() => week && setFrom(shiftTeamWeek(week.from, -7))}>‹</Button>
                <Button type="button" variant="outline" size="sm" disabled={loading || thisWeek} onClick={() => setFrom('')}>{t('teamSchedule.thisWeek')}</Button>
                <Button type="button" variant="outline" size="sm" disabled={loading || !week} aria-label={t('teamSchedule.nextWeek')}
                    onClick={() => week && setFrom(shiftTeamWeek(week.from, 7))}>›</Button>
                {week && <p className="text-sm font-semibold text-[var(--text-primary)]" aria-live="polite" data-testid="team-week-range">
                    {formatScheduleDate(week.from, locale, week.today)} – {formatScheduleDate(week.to, locale, week.today)}</p>}
            </nav>
            {error && week && <AlertBanner variant="danger" compact message={error} action={retry} />}
            {!week && loading && <div role="status" aria-busy="true" className="space-y-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-14 w-full" />)}</div>}
            {!week && !loading && error && <AlertBanner variant="danger" message={error} action={retry} />}
            {week && week.staff.length === 0 && <EmptyState title={t('teamSchedule.noStaff')}
                action={<Link href="/dashboard/staff/new" className="font-semibold text-[var(--accent-text)] underline">{t('teamSchedule.addStaff')}</Link>} />}
            {week && week.staff.length > 0 && <TeamWeekTable week={week} outlined={outlined} status={status}
                onOpen={(member, day) => setEditing({ member, day })} />}
            {week && week.staff.length > 0 && <Legend />}
        </section>

        {week?.daysOffSettings && <Link href="/dashboard/staff/days-off" data-testid="days-off-settings-link"
            className="flex min-h-14 flex-col gap-1 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 transition hover:border-[var(--border-strong)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]">
            <span className="font-semibold text-[var(--text-primary)]">{t('teamSchedule.daysOffSettings')} →</span>
            <span className="text-sm text-[var(--text-secondary)]">{t('teamSchedule.daysOffSettingsHint')}</span>
        </Link>}

        {week && <div id="closures" className="scroll-mt-24"><BranchClosuresPanel branches={week.branches} /></div>}

        {editing && week && <DayEditDialog day={editing.day} staffName={editing.member.name}
            endpoint={`/api/staff/${editing.member.id}/schedule`} timeOffEndpoint={`/api/staff/${editing.member.id}/time-off`}
            revision={editing.member.revision} timezone={week.timezone} today={week.today} branches={week.branches}
            homeBranchId={editing.member.branchId ?? week.branches[0]?.id ?? ''}
            onClose={() => setEditing(null)} onSaved={saved} />}
        <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
    </div>;
}

/** Rows of masters, seven narrow day columns: at 375 px the whole week fits without scrolling sideways. */
function TeamWeekTable({ week, outlined, status, onOpen }: {
    week: TeamWeek; outlined: Map<string, number>; status: (day: TeamDay) => string; onOpen: (member: TeamMember, day: TeamDay) => void;
}) {
    const { t, locale } = useLanguage();
    return <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
        <table className="w-full table-fixed border-collapse text-center" data-testid="team-week">
            <colgroup><col className="w-[4.75rem] sm:w-44" />{week.dates.map(date => <col key={date} />)}</colgroup>
            <thead>
                <tr className="border-b border-[var(--border-subtle)]">
                    <th scope="col" className="px-2 py-2 text-left text-xs font-medium text-[var(--text-muted)]">{t('teamSchedule.master')}</th>
                    {week.dates.map(date => <th key={date} scope="col" className={clsx('px-0.5 py-2 text-xs font-medium',
                        date === week.today ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]')}>
                        <span className="block">{formatIsoWeekdayShort(String(isoWeekday(date)), locale)}</span>
                        <span className={clsx('block text-sm', date === week.today && 'font-bold')}>{Number(date.slice(8))}</span>
                    </th>)}
                </tr>
            </thead>
            <tbody>
                {week.staff.map(member => <tr key={member.id} className="border-b border-[var(--border-subtle)] last:border-b-0" data-testid={`team-row-${member.id}`}>
                    <th scope="row" className="px-2 py-1.5 text-left align-middle">
                        <Link href={`/dashboard/staff/${member.id}/schedule`} aria-label={t('teamSchedule.openMaster').replace('{name}', member.name)}
                            className="line-clamp-2 break-words text-xs font-semibold text-[var(--text-primary)] hover:underline sm:text-sm">{member.name}</Link>
                        {!member.scheduleSet && <Link href={`/dashboard/staff/${member.id}/schedule#week`} data-testid={`team-set-${member.id}`}
                            className="mt-0.5 inline-flex min-h-[28px] items-center text-[11px] font-semibold leading-tight text-[var(--accent-text)] underline sm:text-xs">
                            {t('scheduleForm.setWeekAction')}</Link>}
                    </th>
                    {week.dates.map(date => {
                        const day = member.days.find(item => item.date === date);
                        if (!day) return <td key={date} />;
                        return <td key={date} className="p-0.5">
                            <TeamCell day={day} name={member.name} today={week.today} status={status(day)}
                                toDecide={outlined.get(teamCellKey(member.id, date)) ?? 0} onOpen={() => onOpen(member, day)} />
                        </td>;
                    })}
                </tr>)}
            </tbody>
        </table>
    </div>;
}

function TeamCell({ day, name, today, status, toDecide, onOpen }: {
    day: TeamDay; name: string; today: string; status: string; toDecide: number; onOpen: () => void;
}) {
    const { t, locale } = useLanguage();
    const state = teamCellState(day);
    const span = teamDaySpan(day);
    const editable = teamDayEditable(day, today);
    const label = [
        t('teamSchedule.cellLabel').replace('{name}', name).replace('{date}', formatScheduleDay(day.date, locale)).replace('{status}', status),
        day.source === 'day' ? t('teamSchedule.cellChanged') : '',
        toDecide ? t('teamSchedule.cellToDecide').replace('{count}', String(toDecide)) : '',
    ].filter(Boolean).join(', ');
    const body = <>
        {span ? <><span className="block">{span.start}</span><span className="block">{span.end}</span></>
            : <span className="block">{state === 'off' ? '—' : state === 'unset' ? '?' : t(state === 'closed' ? 'teamSchedule.cell.closed' : 'teamSchedule.cell.notWorking')}</span>}
        {day.source === 'day' && <span aria-hidden="true" className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-[var(--accent-primary)]" />}
    </>;
    // `min-w-0!`: on a phone a button of the cabinet is at least 44 px wide (globals.css), a column of this table is narrower.
    const className = clsx('relative flex min-h-[44px] w-full min-w-0! flex-col items-center justify-center rounded-[var(--radius-md)] px-0 py-1 text-[11px] font-medium leading-tight tabular-nums sm:text-xs',
        CELL[state], toDecide > 0 && 'ring-2 ring-inset ring-[var(--status-danger)]', day.date < today && 'opacity-60');
    return editable
        ? <button type="button" onClick={onOpen} aria-label={label} data-testid={`team-cell-${day.date}`}
            className={clsx(className, 'hover:ring-2 hover:ring-inset hover:ring-[var(--accent-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]')}>{body}</button>
        : <div role="img" aria-label={label} data-testid={`team-cell-${day.date}`} className={className}>{body}</div>;
}

function Legend() {
    const { t } = useLanguage();
    const item = (mark: React.ReactNode, text: string) => <li className="flex items-center gap-1.5">{mark}<span>{text}</span></li>;
    const box = (state: TeamCellState, content: string) => <span aria-hidden="true" className={clsx('inline-flex h-5 min-w-7 items-center justify-center rounded px-1 text-[11px] font-medium', CELL[state])}>{content}</span>;
    return <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-[var(--text-secondary)]" aria-label={t('teamSchedule.title')}>
        {item(box('works', '10:00'), t('teamSchedule.legend.works'))}
        {item(box('off', '—'), t('scheduling.off'))}
        {item(box('not_working', t('teamSchedule.cell.notWorking')), t('scheduleForm.statusAbsence'))}
        {item(box('closed', t('teamSchedule.cell.closed')), t('branchClosed.short'))}
        {item(box('unset', '?'), t('scheduleForm.statusUnset'))}
        {item(<span aria-hidden="true" className="h-2 w-2 rounded-full bg-[var(--accent-primary)]" />, t('teamSchedule.legend.changed'))}
        {item(<span aria-hidden="true" className="h-4 w-5 rounded ring-2 ring-inset ring-[var(--status-danger)]" />, t('teamSchedule.legend.toDecide'))}
    </ul>;
}
