'use client';

import { groupDayByMaster, masterDayEntries, type ElsewhereTime } from '@shared-client/dayCalendar';
import { addDaysYmd } from '@shared-client/scheduleCycle';
import { clsx } from 'clsx';
import { formatInTimeZone } from 'date-fns-tz';
import { type CSSProperties, useEffect, useMemo, useState } from 'react';

import type { BranchRow as BookingViewBranchRow, StaffRow as BookingViewStaffRow, TabKey as BookingViewTabKey } from './bookingsViewTypes';
import { type PlacedVisit, dayScale, placeVisits } from './dayTimeline';
import { useCalendarHistory } from './useCalendarHistory';
import { useStaffElsewhere } from './useStaffElsewhere';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ImportantBadge } from '@/app/dashboard/clients/ImportantNotes';
import { usePinnedNotes } from '@/app/dashboard/clients/usePinnedNotes';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { Button, buttonStyles } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { StatusChip } from '@/components/ui/StatusChip';
import { Tabs } from '@/components/ui/Tabs';
import { isDeletedClientName } from '@/lib/clientCard/clientCardTypes';
import { toCsv } from '@/lib/csv';
import { fetchDashboardBookingsDay, type DashboardBookingRow } from '@/lib/dashboardBookingsPage';
import { getServiceName } from '@/lib/i18nHelpers';
import { logError } from '@/lib/log';
import { dayBoundsInTz } from '@/lib/time';
import { onActiveAgain } from '@/lib/userActivity';

export function BookingsViewTabs({
    value,
    onChange,
    showQueue = false,
}: {
    value: BookingViewTabKey;
    onChange: (value: BookingViewTabKey) => void;
    /** «Очередь» (docs/WALK_IN_QUEUE.md §11) only while the business has the live queue on. */
    showQueue?: boolean;
}) {
    const { t } = useLanguage();

    return (
        <Tabs
            value={value}
            onValueChange={(nextValue) => onChange(nextValue as BookingViewTabKey)}
            stretch
            className="w-full"
            items={[
                { key: 'calendar', label: t('bookings.tabs.calendar', 'День') },
                { key: 'list', label: t('bookings.tabs.list', 'Все записи') },
                ...(showQueue ? [{ key: 'queue', label: t('queue.tab', 'Живая очередь') }] : []),
            ]}
        />
    );
}

/** Pixels of one hour on the wide layout: a half-hour visit keeps both lines of its text. */
const HOUR_PX = 72;

/** A visit on the wide layout is a block in the colour of its status; on a phone it is a row with a status chip. */
const BLOCK: Record<DashboardBookingRow['status'], string> = {
    hold: 'lg:border-dashed lg:border-[var(--status-warning)] lg:bg-[var(--status-warning-soft)] lg:text-[var(--status-warning-text)]',
    confirmed: 'lg:border-[var(--status-info-border)] lg:bg-[var(--status-info-soft)] lg:text-[var(--status-info-text)]',
    paid: 'lg:border-[var(--status-success-border)] lg:bg-[var(--status-success-soft)] lg:text-[var(--status-success-text)]',
    no_show: 'lg:border-[var(--status-danger-border)] lg:bg-[var(--status-danger-soft)] lg:text-[var(--status-danger-text)]',
    cancelled: '',
};

const STATUS_KEY: Record<DashboardBookingRow['status'], string> = {
    hold: 'bookings.status.hold',
    confirmed: 'bookings.status.confirmed',
    paid: 'bookings.status.paid',
    no_show: 'bookings.status.noShow',
    cancelled: 'bookings.status.cancelled',
};

/**
 * The bookings of the shown day, read again when the tab comes back. FE-08: a day that could not be read is an error with
 * a retry, not a free-looking day; a failed second read keeps the day on the screen.
 */
function useDayBookings(bizId: string, date: string, timezone: string) {
    const key = `${bizId}|${date}|${timezone}`;
    const [state, setState] = useState<{ key: string; rows: DashboardBookingRow[] | null }>({ key: '', rows: null });
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        const abort = new AbortController();
        const load = async () => {
            try {
                const rows = await fetchDashboardBookingsDay(bizId, dayBoundsInTz(date, timezone), abort.signal);
                if (!abort.signal.aborted) setState({ key, rows });
            } catch (error) {
                if (abort.signal.aborted) return;
                logError('CalendarDaySection', 'Error loading bookings', error);
                setState((shown) => (shown.key === key && shown.rows ? shown : { key, rows: null }));
            }
        };
        const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
        void load();
        document.addEventListener('visibilitychange', onVisible);
        const stopWaiting = onActiveAgain(() => void load());
        return () => {
            abort.abort();
            document.removeEventListener('visibilitychange', onVisible);
            stopWaiting();
        };
    }, [bizId, date, timezone, key, attempt]);

    const settled = state.key === key;
    return {
        rows: settled ? state.rows : null,
        failed: settled && !state.rows,
        retry: () => { setState({ key: '', rows: null }); setAttempt((value) => value + 1); },
    };
}

/** Where a block stands on the hour scale of a wide screen; a phone ignores it. */
const BLOCK_PLACE = 'lg:absolute lg:left-[var(--visit-left)] lg:top-[var(--visit-top)] lg:h-[var(--visit-height)] lg:w-[var(--visit-width)] lg:p-px';
const blockPlace = (at: PlacedVisit, from: number) => ({
    '--visit-top': `${((at.start - from * 60) / 60) * HOUR_PX}px`,
    '--visit-height': `${Math.max(18, ((at.end - at.start) / 60) * HOUR_PX)}px`,
    '--visit-left': `${(at.lane / at.lanes) * 100}%`,
    '--visit-width': `${100 / at.lanes}%`,
}) as CSSProperties;

/** A time taken in the master's other business: the cell is not free, and nothing more is known here. */
function ElsewhereVisit({ time, at, from, timezone }: { time: ElsewhereTime; at: PlacedVisit; from: number; timezone: string }) {
    const { t } = useLanguage();
    const [start, end] = [time.start_at, time.end_at].map((value) => formatInTimeZone(new Date(value), timezone, 'HH:mm'));
    return (
        <li className={BLOCK_PLACE} style={blockPlace(at, from)} data-testid="calendar-elsewhere">
            <div className="flex min-h-14 items-center gap-3 px-4 py-2.5 text-[var(--text-secondary)] lg:h-full lg:min-h-0 lg:items-start lg:gap-1 lg:overflow-hidden lg:rounded-lg lg:border lg:border-dashed lg:border-[var(--border-strong)] lg:bg-[var(--surface-raised)] lg:px-2 lg:py-0 lg:text-xs lg:leading-4">
                <span className="w-12 shrink-0 tabular-nums lg:hidden">
                    <span className="type-label block">{start}</span>
                    <span className="type-caption block">{end}</span>
                </span>
                <span className="min-w-0 flex-1 text-sm lg:truncate lg:text-xs lg:leading-4" title={`${start}–${end} ${t('bookings.calendar.elsewhere')}`}>
                    <span className="hidden tabular-nums lg:inline">{start} </span>{t('bookings.calendar.elsewhere')}
                </span>
            </div>
        </li>
    );
}

/** One visit: a row of the master's list on a phone, a block on the hour scale on a wide screen. */
function DayVisit({ row, at, from, timezone, important }: { row: DashboardBookingRow; at: PlacedVisit; from: number; timezone: string; important: boolean }) {
    const { t, locale } = useLanguage();
    const start = formatInTimeZone(new Date(row.start_at), timezone, 'HH:mm');
    const end = formatInTimeZone(new Date(row.end_at), timezone, 'HH:mm');
    const client = isDeletedClientName(row.client_name)
        ? t('clients.deleted', 'Удалённый клиент')
        : row.client_name?.trim() || (row.client_id ? t('bookings.workspace.client', 'Клиент') : t('bookings.workspace.walkIn', 'Клиент у стойки'));
    const names = row.booking_services.map((item) => (item.service ? getServiceName(item.service, locale) : '')).filter(Boolean).join(' + ')
        || (row.service ? getServiceName(row.service, locale) : '');
    // A visit of the live queue says so: its time is an estimate and moves with the queue.
    const services = [row.walk_in ? t('queue.workspace.title') : '', names].filter(Boolean).join(' · ');
    const status = t(STATUS_KEY[row.status]);
    const label = [`${start}–${end}`, client, services, status].filter(Boolean).join(', ');
    // A block of less than half an hour has room for one line.
    const oneLine = at.end - at.start < 30;
    return (
        <li
            className={BLOCK_PLACE}
            style={blockPlace(at, from)}
        >
            <Link
                href={`/booking/${row.id}`}
                title={label}
                aria-label={label}
                data-testid="calendar-booking"
                className={clsx(
                    'flex min-h-14 items-center gap-3 px-4 py-2.5 transition hover:bg-[var(--surface-raised)] lg:h-full lg:min-h-0 lg:items-start lg:gap-1 lg:overflow-hidden lg:rounded-lg lg:border lg:px-2 lg:py-0 lg:text-xs lg:leading-4 lg:hover:brightness-95',
                    BLOCK[row.status],
                )}
            >
                <span className="w-12 shrink-0 tabular-nums lg:hidden">
                    <span className="type-label block text-[var(--text-primary)]">{start}</span>
                    <span className="type-caption block text-[var(--text-muted)]">{end}</span>
                </span>
                <span className="min-w-0 flex-1">
                    {/* The sizes are spelled out: `.type-label` stands outside the layers and would beat the smaller ones of the block. */}
                    <span className={clsx('block truncate text-[length:var(--type-label-size)] font-semibold leading-[var(--type-label-line)] text-[var(--text-primary)] lg:text-xs lg:text-inherit', oneLine ? 'lg:leading-3.5' : 'lg:leading-4')}>
                        <span className="hidden tabular-nums lg:inline">{start} </span>
                        {client}
                        {oneLine && services ? <span className="hidden font-normal lg:inline"> · {services}</span> : null}
                    </span>
                    <span className={clsx('block truncate text-[length:var(--type-caption-size)] leading-[var(--type-caption-line)] text-[var(--text-secondary)] lg:text-xs lg:leading-4 lg:text-inherit', oneLine && 'lg:hidden')}>{services}</span>
                </span>
                {important ? <ImportantBadge /> : null}
                <StatusChip status={row.status} label={status} className="shrink-0 lg:hidden" />
            </Link>
        </li>
    );
}

/** «День»: who comes to whom and when. Masters stand one under another on a phone and side by side on a wide screen. */
export function CalendarDaySection({
    bizId,
    staff,
    branches,
    timezone,
}: {
    bizId: string;
    staff: BookingViewStaffRow[];
    branches: BookingViewBranchRow[];
    timezone: string;
}) {
    const { t } = useLanguage();
    const { date, setDate, selectedBranchId, setSelectedBranchId } = useCalendarHistory(bizId, timezone, branches);
    const { rows, failed, retry } = useDayBookings(bizId, date, timezone);
    const days = useMemo(() => groupDayByMaster(staff, rows ?? [], selectedBranchId === 'all' ? null : selectedBranchId), [staff, rows, selectedBranchId]);
    const elsewhere = useStaffElsewhere(bizId, date, timezone, rows);
    const columns = useMemo(() => days.map(({ member, bookings }) => {
        const entries = masterDayEntries(member.id, bookings, elsewhere);
        return { member, bookings, entries, spans: entries.map(({ booking, elsewhere: time }) => booking ?? { ...time, id: `elsewhere-${time.start_at}` }) };
    }), [days, elsewhere]);
    const { from, to } = useMemo(() => dayScale(columns.flatMap((day) => day.spans), timezone), [columns, timezone]);
    // «Важно» (client card step 2): an icon on the visit of a client with a pinned note
    const pins = usePinnedNotes(bizId, (rows ?? []).map((row) => row.id));
    const hours = Array.from({ length: to - from + 1 }, (_, index) => from + index);
    const branchName = (id: string) => (branches.length > 1 && selectedBranchId === 'all' ? branches.find((branch) => branch.id === id)?.name : undefined);

    function exportCsv() {
        const csv = toCsv([
            ['id', 'staff_id', 'start_at', 'end_at', 'status'],
            ...(rows ?? []).map((row) => [
                row.id,
                row.staff_id,
                formatInTimeZone(new Date(row.start_at), timezone, 'yyyy-MM-dd HH:mm'),
                formatInTimeZone(new Date(row.end_at), timezone, 'yyyy-MM-dd HH:mm'),
                row.status,
            ]),
        ]);
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `bookings-${date}.csv`;
        link.click();
        URL.revokeObjectURL(url);
    }

    return (
        <section className="space-y-4 rounded-[24px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-[var(--shadow-md)] sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="type-section-title text-[var(--text-primary)]">{t('bookings.calendar.title', 'Календарь на день')}</h2>
                <div className="flex flex-wrap items-center gap-3">
                    {branches.length > 1 && (
                        <select
                            className="min-h-[40px] rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] px-4 py-2.5 text-sm text-[var(--text-primary)] outline-none transition-all duration-[var(--motion-base)] hover:border-[var(--border-strong)] focus:border-[var(--focus-ring)]"
                            value={selectedBranchId}
                            onChange={(event) => setSelectedBranchId(event.target.value)}
                            aria-label={t('bookings.calendar.branchFilter', 'Фильтр по филиалу')}
                        >
                            <option value="all">{t('bookings.calendar.allBranches', 'Все филиалы')}</option>
                            {branches.map((branch) => (
                                <option key={branch.id} value={branch.id}>
                                    {branch.name}
                                </option>
                            ))}
                        </select>
                    )}
                    <div className="flex w-full items-center gap-2 sm:w-auto">
                        <Button type="button" variant="outline" aria-label={t('bookings.calendar.prevDay')} onClick={() => setDate(addDaysYmd(date, -1))}>←</Button>
                        <input
                            className="min-h-[40px] rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] px-4 py-2.5 text-[var(--text-primary)] outline-none transition-all duration-[var(--motion-base)] hover:border-[var(--border-strong)] focus:border-[var(--focus-ring)] min-w-0 flex-1"
                            type="date"
                            value={date}
                            onChange={(event) => setDate(event.target.value)}
                            aria-label={t('bookings.calendar.date', 'Дата календаря')}
                        />
                        <Button type="button" variant="outline" aria-label={t('bookings.calendar.nextDay')} onClick={() => setDate(addDaysYmd(date, 1))}>→</Button>
                    </div>
                    <button
                        className="motion-interactive inline-flex min-h-[40px] items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] px-4 py-2.5 text-sm font-medium text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                        onClick={exportCsv}
                        disabled={!rows}
                        aria-label={t('bookings.calendar.exportCsv', 'Экспорт CSV')}
                    >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                        {t('bookings.calendar.exportCsv', 'Экспорт CSV')}
                    </button>
                </div>
            </div>

            {failed ? (
                <LoadFailedNotice title={t('bookings.calendar.loadError', 'Не удалось загрузить записи на этот день')} onRetry={retry} />
            ) : !rows ? (
                <p role="status" className="py-6 text-center text-sm text-[var(--text-muted)]">{t('bookings.list.loading', 'Загрузка...')}</p>
            ) : days.length === 0 ? (
                <EmptyState
                    compact
                    title={t(selectedBranchId === 'all' ? 'bookings.calendar.noStaff' : 'bookings.calendar.noStaffInBranch')}
                    description={t(selectedBranchId === 'all' ? 'bookings.calendar.noStaffHint' : 'bookings.calendar.noStaffInBranchHint')}
                    action={
                        <Link href="/dashboard/staff/new" className={buttonStyles({ variant: 'outline', size: 'md' })}>
                            {t('teamSchedule.addStaff', 'Добавить мастера')}
                        </Link>
                    }
                />
            ) : (
                <div className="lg:overflow-x-auto">
                    <div
                        className="space-y-4 lg:grid lg:space-y-0"
                        style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(10rem, 1fr))`, '--day-height': `${(to - from) * HOUR_PX}px` } as CSSProperties}
                    >
                        <div aria-hidden="true" className="relative hidden lg:mt-14 lg:block">
                            {hours.map((hour) => (
                                <span key={hour} className="type-caption absolute right-3 -translate-y-1/2 tabular-nums text-[var(--text-muted)]" style={{ top: (hour - from) * HOUR_PX }}>
                                    {`${String(hour).padStart(2, '0')}:00`}
                                </span>
                            ))}
                        </div>
                        {columns.map(({ member, bookings, entries, spans }) => {
                            const places = placeVisits(spans, timezone);
                            return (
                                <section
                                    key={member.id}
                                    aria-label={member.full_name}
                                    data-testid="calendar-master"
                                    className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] lg:min-w-0 lg:overflow-visible lg:rounded-none lg:border-y-0 lg:border-r-0"
                                >
                                    <div className="flex items-center justify-between gap-3 bg-[var(--surface-raised)] px-4 py-2.5 lg:h-14 lg:bg-transparent lg:px-3 lg:py-0">
                                        <div className="min-w-0">
                                            <h3 className="type-label truncate text-[var(--text-primary)]">{member.full_name}</h3>
                                            {branchName(member.branch_id) ? <p className="type-caption truncate text-[var(--text-muted)]">{branchName(member.branch_id)}</p> : null}
                                        </div>
                                        <span className="type-caption shrink-0 text-[var(--text-muted)]">{bookings.length || (entries.length === 0 && t('bookings.calendar.free'))}</span>
                                    </div>
                                    <div className="lg:relative lg:mb-3 lg:h-[var(--day-height)]">
                                        {hours.map((hour) => (
                                            <span key={hour} aria-hidden="true" className="absolute inset-x-0 hidden border-t border-[var(--border-subtle)] lg:block" style={{ top: (hour - from) * HOUR_PX }} />
                                        ))}
                                        {entries.length > 0 ? (
                                            <ul className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] lg:divide-y-0 lg:border-t-0">
                                                {entries.map(({ booking: row, elsewhere: time }, index) => {
                                                    const { id } = spans[index];
                                                    const at = places.get(id)!;
                                                    return row ? <DayVisit key={id} row={row} at={at} from={from} timezone={timezone} important={pins.has(row.id)} />
                                                        : <ElsewhereVisit key={id} time={time} at={at} from={from} timezone={timezone} />;
                                                })}
                                            </ul>
                                        ) : null}
                                    </div>
                                </section>
                            );
                        })}
                    </div>
                </div>
            )}
        </section>
    );
}
