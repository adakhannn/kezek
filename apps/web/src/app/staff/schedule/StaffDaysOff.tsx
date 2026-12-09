'use client';

import type { DayOffBooking, DayOffCell, DayOffClaimResult, DayOffMasterBoard, DayOffOccupant, DayOffWeek } from '@shared-client/dayOff';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useSelectedStaffId } from '../staffSelectionContext';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { Skeleton } from '@/components/ui/Skeleton';
import {
    CELL_TONE,
    bookingLine,
    dayLabel,
    dayOffErrorText,
    dayOffFetch,
    fillDayOffText as fill,
    isDayOffHidden,
    jsonInit,
    masterCellLines,
    opensAtText,
    weekdayLabel,
    dayMonthLabel,
    type CellTone,
    type DayOffApiResult,
    type DayOffLocale,
    type DayOffT,
} from '@/lib/dayOff/dayOffView';
import { staffSelectionHeaders } from '@/lib/staffSelection';

const ENDPOINT = '/api/staff/me/days-off';

type Pending = { kind: 'pick'; cell: DayOffCell } | { kind: 'cancel'; cell: DayOffCell; claimId: string };
type Refusal = { message: string; bookings?: DayOffBooking[]; date?: string };

const TONE_CLASS: Record<CellTone, string> = {
    mine: 'border-[var(--ink-fill)] bg-[var(--ink-fill)] text-[var(--on-ink)]',
    free: 'border-[var(--border-default)] bg-[var(--surface-card)] text-[var(--text-primary)]',
    taken: 'border-[var(--border-subtle)] bg-[var(--surface-raised)] text-[var(--text-primary)]',
    warning: 'border-[color:color-mix(in_srgb,var(--status-warning)_40%,transparent)] bg-[var(--status-warning-soft)] text-[var(--text-primary)]',
    muted: 'border-[var(--border-subtle)] bg-[var(--surface-raised)] text-[var(--text-muted)]',
};

/**
 * «Выходные» of the staff cabinet (day-off SPEC v3 §4.6, CONTRACT §4): this week (read-only) and next
 * week with one row per day: free, taken by a colleague (name, branch), absence («Отсутствует: имя», no
 * reason), regular day off, non-working, own. Pick and cancel go through confirmations; «поменять» is
 * cancel then pick. The block hides itself when the feature is off for the deployment (503) or the
 * business (403 day_off_disabled).
 */
export default function StaffDaysOff() {
    const { t: translate, locale } = useLanguage();
    const t = translate as DayOffT;
    const lang = locale as DayOffLocale;
    const staffId = useSelectedStaffId();
    const [board, setBoard] = useState<DayOffMasterBoard | null>(null);
    const [hidden, setHidden] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [weekIndex, setWeekIndex] = useState<'0' | '1'>('1');
    const [pending, setPending] = useState<Pending | null>(null);
    const [busy, setBusy] = useState(false);
    const [refusal, setRefusal] = useState<Refusal | null>(null);
    const [notice, setNotice] = useState('');
    const inFlight = useRef(false);

    const headers = staffSelectionHeaders(staffId);
    const headerKey = staffId ?? '';

    const apply = useCallback((result: DayOffApiResult<DayOffMasterBoard>) => {
        if (result.ok) {
            setBoard(result.data);
            setLoadError('');
            return true;
        }
        if (isDayOffHidden(result)) {
            setHidden(true);
            return false;
        }
        setLoadError(result.message || t('staffDaysOff.loadError'));
        return false;
    }, [t]);

    const read = useCallback(() => dayOffFetch<DayOffMasterBoard>(ENDPOINT, { headers: staffSelectionHeaders(headerKey || null) }), [headerKey]);
    const load = useCallback(async () => apply(await read()), [apply, read]);

    useEffect(() => {
        let active = true;
        void read().then((result) => { if (active) apply(result); });
        return () => { active = false; };
    }, [apply, read]);

    if (hidden) return null;

    async function submit() {
        if (!pending || inFlight.current) return;
        inFlight.current = true;
        setBusy(true);
        setRefusal(null);
        setNotice('');
        const date = pending.cell.date;
        const result = pending.kind === 'pick'
            ? await dayOffFetch<DayOffClaimResult>(ENDPOINT, jsonInit('POST', { date }, headers))
            : await dayOffFetch<{ claimId: string; date: string }>(`${ENDPOINT}/${pending.claimId}/cancel`, jsonInit('POST', {}, headers));
        setPending(null);
        if (result.ok) {
            setNotice(fill(t(pending.kind === 'pick' ? 'staffDaysOff.picked' : 'staffDaysOff.cancelled'), { date: dayLabel(date, lang) }));
        } else if (isDayOffHidden(result)) {
            setHidden(true);
        } else if (result.error === 'day_off_taken') {
            const occupants = (result.details?.occupants ?? []) as DayOffOccupant[];
            const name = occupants[0]?.name;
            setRefusal({ message: name ? fill(t('staffDaysOff.takenToast'), { name }) : t('staffDaysOff.error.taken') });
        } else if (result.error === 'day_off_has_bookings') {
            setRefusal({
                message: t('staffDaysOff.bookingsHint'),
                bookings: (result.details?.bookings ?? []) as DayOffBooking[],
                date,
            });
        } else {
            setRefusal({ message: dayOffErrorText(result, t, lang, board?.window.timeZone ?? 'Asia/Bishkek') });
        }
        // Every answer re-reads the board: a refusal means the screen was out of date.
        await load();
        inFlight.current = false;
        setBusy(false);
    }

    const header = (
        <div className="space-y-1">
            <h2 id="days-off-title" className="text-lg font-semibold text-[var(--text-primary)]">{t('staffDaysOff.title')}</h2>
            <p className="text-sm text-[var(--text-secondary)]">{t('staffDaysOff.subtitle')}</p>
        </div>
    );

    if (!board) {
        return (
            <section aria-labelledby="days-off-title" className="space-y-4 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:p-5">
                {header}
                {loadError ? (
                    <AlertBanner variant="danger" message={loadError}
                        action={<Button type="button" size="sm" variant="secondary" onClick={() => void load()}>{t('staffDaysOff.retry')}</Button>} />
                ) : (
                    <div className="space-y-2" aria-busy="true">
                        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-14 w-full" />)}
                    </div>
                )}
            </section>
        );
    }

    const week: DayOffWeek = board.weeks[Number(weekIndex) as 0 | 1];
    const zone = board.window.timeZone;
    const fixed = board.mode === 'fixed' || board.quotaPerWeek === 0;
    const nextWeek = board.weeks[1];
    const hasMine = week.days.some((cell) => cell.state === 'mine' && cell.canCancel);

    let status: string;
    if (fixed) status = t('staffDaysOff.fixedMode');
    else if (weekIndex === '0') status = t('staffDaysOff.frozenNote');
    else if (!board.window.isOpen) status = opensAtText(board.window.opensAt, zone, t, lang);
    else status = t('staffDaysOff.openUntil');

    const groupBranches = week.group && week.group.branches.length > 1 ? week.group.branches.map((branch) => branch.name).join(', ') : '';

    return (
        <section aria-labelledby="days-off-title" id="days-off" className="space-y-4 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:p-5" data-testid="staff-days-off">
            <div className="flex flex-wrap items-start justify-between gap-3">
                {header}
                {!fixed && (
                    <span className="rounded-[var(--radius-chip)] bg-[var(--surface-raised)] px-2.5 py-1 text-sm font-semibold text-[var(--text-primary)]" data-testid="days-off-quota">
                        {fill(t('staffDaysOff.quota'), { used: nextWeek.used, quota: board.quotaPerWeek })}
                    </span>
                )}
            </div>

            <SegmentedControl
                ariaLabel={t('staffDaysOff.title')}
                value={weekIndex}
                onChange={(value) => { setWeekIndex(value); setRefusal(null); }}
                options={[
                    { value: '0', label: t('staffDaysOff.thisWeek') },
                    { value: '1', label: t('staffDaysOff.nextWeek') },
                ]}
                fullWidth
            />

            <p className="text-sm text-[var(--text-secondary)]" data-testid="days-off-status">{status}</p>
            {groupBranches && <p className="text-sm text-[var(--text-muted)]">{fill(t('staffDaysOff.groupNote'), { branches: groupBranches })}</p>}
            {hasMine && <p className="text-sm text-[var(--text-muted)]">{t('staffDaysOff.changeHint')}</p>}

            {refusal && (
                <div role="alert" className="space-y-2 rounded-[var(--radius-card)] border border-[color:color-mix(in_srgb,var(--status-warning)_40%,transparent)] bg-[var(--status-warning-soft)] p-3 text-sm text-[var(--text-primary)]">
                    <p className="font-semibold">{refusal.message}</p>
                    {refusal.bookings && refusal.bookings.length > 0 && (
                        <>
                            <p className="text-[var(--text-secondary)]">{t('staffDaysOff.bookingsTitle')}{refusal.date ? ` · ${dayLabel(refusal.date, lang)}` : ''}</p>
                            <ul className="space-y-1">
                                {refusal.bookings.map((booking) => <li key={booking.id}>{bookingLine(booking, zone)}</li>)}
                            </ul>
                        </>
                    )}
                </div>
            )}
            {notice && <p role="status" className="text-sm font-semibold text-[var(--status-success)]">{notice}</p>}

            <ul className="space-y-2" data-testid="days-off-days">
                {week.days.map((cell) => {
                    const lines = masterCellLines(cell, t, lang, week.group, staffId);
                    const tone = CELL_TONE[cell.state];
                    const mine = tone === 'mine';
                    return (
                        <li key={cell.date} data-state={cell.state} data-date={cell.date}
                            className={`flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius-card)] border px-3 py-2 ${TONE_CLASS[tone]}`}>
                            <div className="w-24 shrink-0">
                                <div className={`text-xs uppercase ${mine ? 'text-[var(--on-ink)]' : 'text-[var(--text-muted)]'}`}>{weekdayLabel(cell.date, lang)}</div>
                                <div className="whitespace-nowrap text-sm font-semibold">{dayMonthLabel(cell.date, lang)}</div>
                            </div>
                            <div className="min-w-0 flex-1 basis-32 text-sm">
                                {lines.map((line, index) => (
                                    <div key={index} className={index === 0 ? 'font-medium' : mine ? 'text-[var(--on-ink)]' : 'text-[var(--text-secondary)]'}>{line}</div>
                                ))}
                                {cell.state === 'has_bookings' && !fixed && week.editable && (
                                    <div className="text-[var(--text-secondary)]">{t('staffDaysOff.bookingsHint')}</div>
                                )}
                            </div>
                            {cell.canPick && (
                                <Button type="button" size="sm" variant="primary" className="w-full sm:w-auto" disabled={busy}
                                    onClick={() => { setRefusal(null); setPending({ kind: 'pick', cell }); }}>
                                    {t('staffDaysOff.pickAction')}
                                </Button>
                            )}
                            {cell.canCancel && cell.mine && (
                                <Button type="button" size="sm" variant="secondary" className="w-full sm:w-auto" disabled={busy}
                                    onClick={() => { setRefusal(null); setPending({ kind: 'cancel', cell, claimId: cell.mine!.claimId }); }}>
                                    {t('staffDaysOff.cancelAction')}
                                </Button>
                            )}
                        </li>
                    );
                })}
            </ul>

            <ConfirmDialog
                open={pending !== null}
                onClose={() => { if (!busy) setPending(null); }}
                onConfirm={() => void submit()}
                isLoading={busy}
                title={pending
                    ? fill(t(pending.kind === 'pick' ? 'staffDaysOff.pickTitle' : 'staffDaysOff.cancelTitle'), { date: dayLabel(pending.cell.date, lang) })
                    : ''}
                message={pending?.kind === 'pick' ? t('staffDaysOff.pickBody') : t('staffDaysOff.changeHint')}
                confirmLabel={pending?.kind === 'pick' ? t('staffDaysOff.pickAction') : t('staffDaysOff.cancelAction')}
                cancelLabel={pending?.kind === 'cancel' ? t('staffDaysOff.keepAction') : t('common.cancel')}
                confirmVariant={pending?.kind === 'cancel' ? 'danger' : 'primary'}
            />
        </section>
    );
}
