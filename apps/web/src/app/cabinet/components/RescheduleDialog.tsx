'use client';

import { countsForMove, loadMoveSlots, type FreeSlot } from '@shared-client/slots';
import { formatInTimeZone } from 'date-fns-tz';
import { useEffect, useMemo, useState } from 'react';

import { rescheduleBaseDay, rescheduleCountsInput, rescheduleNearestDay, rescheduleOpeningDay } from './rescheduleModel';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { NearestDayButton } from '@/app/b/[slug]/flow/TimeStep';
import type { FlowLocale } from '@/app/b/[slug]/flow/bookingFormat';
import { dayHeading, dayStripItems, freeCountText, monthCaption } from '@/app/b/[slug]/flow/timeStepModel';
import { useDayCounts } from '@/app/b/[slug]/hooks/useDayCounts';
import { Button } from '@/components/ui/Button';
import { DayStrip } from '@/components/ui/DayStrip';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { SlotGrid, slotPartOfDay, type SlotGridGroup } from '@/components/ui/SlotGrid';
import { postBookingReschedule, rescheduleDays } from '@/lib/bookingRescheduleClient';
import { logWarn } from '@/lib/log';
import { supabase } from '@/lib/supabaseClient';
import { toLabel } from '@/lib/time';

type SlotsState =
    | { day: string; status: 'loading' }
    | { day: string; status: 'ready'; slots: FreeSlot[] }
    | { day: string; status: 'error' };

export type RescheduleBooking = {
    id: string;
    bizId: string;
    branchId: string;
    staffId: string;
    startAt: string;
    durationMin: number;
    timeZone: string;
    /** The booking's services: S4 counts per day. Empty = no bars, every day offered. */
    serviceIds: string[];
};

/**
 * «Перенести запись» (direction C §5.6): a sheet with «Время»'s parts — the hint, the month caption, the
 * day ribbon with package S counts for the booking's branch, master and services (`GET
 * /api/public/availability/days`, without cookies, as on «Время»), the day heading with the live count
 * and the free times in Утро / День / Вечер rows; «Не переносить» and «Перенести» at the bottom. 30 days
 * as before; bars on the first 14 (S's range). Counts never block the move: without them the days are
 * just days. The times are asked for the booking itself (client_booking_move_starts), so it does not
 * stand in its own way; the move is POST /api/bookings/[id]/reschedule.
 */
export default function RescheduleDialog({
    open,
    onClose,
    onRescheduled,
    booking,
}: {
    open: boolean;
    onClose: () => void;
    onRescheduled: () => void;
    booking: RescheduleBooking;
}) {
    const { t, locale } = useLanguage();
    const flowLocale: FlowLocale = locale === 'ky' || locale === 'en' ? locale : 'ru';
    const tz = booking.timeZone;
    const days = useMemo(() => rescheduleDays(tz), [tz]);
    const today = days[0];
    const bookingDay = formatInTimeZone(new Date(booking.startAt), tz, 'yyyy-MM-dd');
    const countsInput = useMemo(
        () => (open ? rescheduleCountsInput(booking, booking.serviceIds, today) : null),
        [open, booking, today],
    );
    const dayCounts = useDayCounts(countsInput);
    const counts = useMemo(() => countsForMove(dayCounts.counts, bookingDay), [dayCounts.counts, bookingDay]);

    // Until a day is tapped the sheet follows the booking's day (or the next day S says is open).
    const [chosenDay, setChosenDay] = useState<string | null>(null);
    const day = chosenDay ?? rescheduleOpeningDay(days, rescheduleBaseDay(days, bookingDay), counts);
    // The slot read waits for the counts, so the opening day does not jump under the grid.
    const waitingForDay = !chosenDay && dayCounts.loading;

    const [slotsState, setSlotsState] = useState<SlotsState>({ day, status: 'loading' });
    const [selected, setSelected] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [reloadKey, setReloadKey] = useState(0);

    useEffect(() => {
        if (!open || waitingForDay) return;
        let cancelled = false;
        setSlotsState({ day, status: 'loading' });
        loadMoveSlots(supabase, booking, day)
            .then((slots) => { if (!cancelled) setSlotsState({ day, status: 'ready', slots }); })
            .catch((reason: unknown) => {
                if (cancelled) return;
                logWarn('RescheduleDialog', 'Failed to load slots', reason);
                setSlotsState({ day, status: 'error' });
            });
        return () => { cancelled = true; };
    }, [open, waitingForDay, day, booking, reloadKey]);

    const current: SlotsState = !waitingForDay && slotsState.day === day ? slotsState : { day, status: 'loading' };
    const readySlots = current.status === 'ready' ? current.slots : null;
    const slots = useMemo(() => readySlots ?? [], [readySlots]);
    // The ribbon never contradicts the grid: the chosen day's bar is the number of buttons below.
    const live = current.status === 'ready' ? { day, count: slots.length } : null;
    const dayItems = dayStripItems({ dates: days, today, locale: flowLocale, t, counts, isDayOff: () => false, live });
    const nearest = current.status === 'ready' && slots.length === 0 ? rescheduleNearestDay(days, day, counts) : null;

    const groups = useMemo<SlotGridGroup[]>(() => {
        const byPart: Record<'morning' | 'afternoon' | 'evening', SlotGridGroup['slots'][number][]> = { morning: [], afternoon: [], evening: [] };
        for (const slot of slots) {
            const start = new Date(slot.start_at);
            byPart[slotPartOfDay(Number(formatInTimeZone(start, tz, 'H')))].push({ key: slot.start_at, label: toLabel(start, tz) });
        }
        return [
            { key: 'morning', label: t('booking.time.morning', 'Утро'), slots: byPart.morning },
            { key: 'afternoon', label: t('booking.time.afternoon', 'День'), slots: byPart.afternoon },
            { key: 'evening', label: t('booking.time.evening', 'Вечер'), slots: byPart.evening },
        ];
    }, [slots, tz, t]);

    function pickDay(value: string) {
        setChosenDay(value);
        setSelected(null);
        setError(null);
    }

    async function submit() {
        if (!selected) return;
        setSubmitting(true);
        setError(null);
        try {
            const outcome = await postBookingReschedule(booking.id, selected);
            if (outcome.ok) {
                onRescheduled();
                return;
            }
            setError(outcome.message ?? t('cabinet.bookings.reschedule.error', 'Не удалось перенести запись'));
            if (outcome.error === 'booking_slot_unavailable') {
                setSelected(null);
                setReloadKey((key) => key + 1);
            }
        } catch (reason) {
            logWarn('RescheduleDialog', 'Reschedule request failed', reason);
            setError(t('cabinet.bookings.reschedule.error', 'Не удалось перенести запись'));
        } finally {
            setSubmitting(false);
        }
    }

    let body;
    if (current.status === 'loading') {
        body = (
            <div role="status" aria-label={t('cabinet.bookings.reschedule.loading', 'Загружаем свободное время...')} className="grid grid-cols-[86px_minmax(0,1fr)] py-2.5" data-testid="reschedule-loading">
                <span />
                <div className="grid grid-cols-3 gap-1.5 min-[700px]:grid-cols-6">
                    {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-11 rounded-[var(--radius-chip)]" />)}
                </div>
            </div>
        );
    } else if (current.status === 'error') {
        body = (
            <div className="flex flex-wrap items-center gap-3 py-1" data-testid="reschedule-error">
                <p className="kz-type-body text-[var(--status-danger)]">{t('cabinet.bookings.reschedule.loadError', 'Не удалось загрузить свободное время.')}</p>
                <Button type="button" size="md" variant="outline" onClick={() => setReloadKey((key) => key + 1)}>
                    {t('cabinet.bookings.reschedule.retry', 'Повторить')}
                </Button>
            </div>
        );
    } else if (slots.length === 0) {
        body = (
            <div className="space-y-1 py-1" data-testid="reschedule-empty">
                <p className="kz-type-body text-[var(--text-secondary)]" aria-live="polite">
                    {t('cabinet.bookings.reschedule.empty', 'На этот день свободного времени нет. Выберите другой день.')}
                </p>
                {nearest ? <NearestDayButton day={nearest} onSelect={pickDay} locale={flowLocale} t={t} /> : null}
            </div>
        );
    } else {
        body = (
            <SlotGrid
                columns={3}
                groups={groups}
                selectedKey={selected}
                onSelect={(key) => { setSelected(key); setError(null); }}
            />
        );
    }

    return (
        <Dialog
            open={open}
            onClose={() => { if (!submitting) onClose(); }}
            dismissible={!submitting}
            size="lg"
            variant="sheet"
            title={t('cabinet.bookings.reschedule.title', 'Перенести запись')}
            description={t('cabinet.bookings.reschedule.description', 'Мастер, филиал и услуги останутся прежними.')}
            footer={
                <div className="grid grid-cols-2 gap-3">
                    <Button type="button" variant="outline" size="lg" fullWidth onClick={onClose} disabled={submitting}>
                        {t('cabinet.bookings.reschedule.keep', 'Не переносить')}
                    </Button>
                    <Button type="button" variant="primary" size="lg" fullWidth onClick={submit} disabled={!selected || submitting} isLoading={submitting} data-testid="reschedule-confirm">
                        {t('cabinet.bookings.reschedule.confirm', 'Перенести')}
                    </Button>
                </div>
            }
        >
            <div className="space-y-6" data-testid="reschedule-sheet">
                <div className="space-y-2">
                    <p className="kz-type-caption text-[var(--text-muted)]" data-testid="reschedule-month">{monthCaption(days, flowLocale)}</p>
                    {/* Phones: the ribbon scrolls edge to edge, the first day aligned with the content. */}
                    <DayStrip
                        days={dayItems}
                        selectedKey={day}
                        onSelect={pickDay}
                        countsLoading={dayCounts.loading}
                        ariaLabel={t('booking.time.days', 'Выберите день')}
                        className="-mx-5! px-5! scroll-px-5"
                    />
                </div>
                <section aria-labelledby="reschedule-day-heading" className="space-y-2">
                    <div className="flex items-baseline justify-between gap-3">
                        <h4 id="reschedule-day-heading" className="kz-type-headline min-w-0 text-[var(--text-primary)]" data-testid="reschedule-day-heading">
                            {dayHeading(day, flowLocale)}
                        </h4>
                        {current.status === 'ready' && slots.length > 0 ? (
                            <span className="kz-type-caption kz-tabular shrink-0 text-[var(--text-muted)]" data-testid="reschedule-day-count">
                                {freeCountText(slots.length, flowLocale, t)}
                            </span>
                        ) : null}
                    </div>
                    {body}
                </section>
                {error ? <p role="alert" className="kz-type-body text-[var(--status-danger)]">{error}</p> : null}
            </div>
        </Dialog>
    );
}
