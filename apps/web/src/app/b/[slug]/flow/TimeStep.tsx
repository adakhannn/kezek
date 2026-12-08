'use client';

import type { AvailabilityWindow } from '@shared-client/availability';
import { formatInTimeZone } from 'date-fns-tz';
import { useMemo, type ReactNode } from 'react';

import type { Slot, Staff } from '../types';

import { StepNotice } from './ChoiceSteps';
import { dayName, type FlowLocale } from './bookingFormat';

import { AlertBanner } from '@/components/ui/AlertBanner';
import { AvailabilityStrip } from '@/components/ui/AvailabilityStrip';
import { Button } from '@/components/ui/Button';
import { ChoiceChips, type ChoiceChip } from '@/components/ui/ChoiceChips';
import { DayStrip, type DayStripDay } from '@/components/ui/DayStrip';
import { Skeleton } from '@/components/ui/Skeleton';
import { SlotGrid, slotPartOfDay, type SlotGridGroup } from '@/components/ui/SlotGrid';
import { formatStaffName } from '@/lib/i18nHelpers';
import { toLabel } from '@/lib/time';

export { slotsForGrid } from './timeStepModel';

type T = (key: string, fallback?: string) => string;

/** A slot's key in the grid: start and master, so «any master» times stay tied to who serves them. */
export function slotKey(slot: Pick<Slot, 'start_at' | 'staff_id'>): string {
    return `${slot.start_at}|${slot.staff_id}`;
}

export type TimeStepStrip = { mask: string; window: AvailabilityWindow; nowPosition: number | null; label: string };

type TimeStepProps = {
    /** Services (back to the salon page), master and branch (sheets). */
    chips: ChoiceChip[];
    /** Banners under the chips (rebook notices, the client's own bookings that day). */
    notices?: ReactNode;
    /** «Декабрь» or «Декабрь – январь». */
    monthCaption: string;
    days: DayStripDay[];
    selectedDay: string;
    onSelectDay: (day: string) => void;
    /** S4 counts are loading: the bars are skeletons. */
    countsLoading: boolean;
    /** «Среда, 9 декабря». */
    heading: string | null;
    /** «12 окон» — the number of buttons below (or S's count while more pages exist). */
    countLabel: string | null;
    /** The big strip of the chosen day from the live slots, with its visible text. */
    strip: TimeStepStrip | null;
    /** The slots of the day, already one per time for «Любой мастер». */
    slots: Slot[];
    selectedKey: string | null;
    onSelectSlot: (slot: Slot) => void;
    loading: boolean;
    error: string | null;
    onRetry: () => void;
    anyMaster: boolean;
    staff: Staff[];
    timezone: string;
    hasMore: boolean;
    loadingMore: boolean;
    moreError: string | null;
    onLoadMore: () => void;
    /** What an empty day shows (the nearest day, nothing in two weeks, no master for these services). */
    empty: ReactNode;
    locale: FlowLocale;
    t: T;
};

/**
 * «Время» (direction C §5.3): the choice as chips, the 14-day ribbon with free-time counts (month caption
 * above it), the day heading with the live count, the big strip with its text and the free times in
 * Утро / День / Вечер rows. Slot reads, holds and the booking call are those of the old step.
 */
export function TimeStep({
    chips, notices, monthCaption, days, selectedDay, onSelectDay, countsLoading, heading, countLabel, strip,
    slots, selectedKey, onSelectSlot, loading, error, onRetry, anyMaster, staff, timezone, hasMore, loadingMore,
    moreError, onLoadMore, empty, locale, t,
}: TimeStepProps) {
    const groups = useMemo<SlotGridGroup[]>(() => {
        const byPart: Record<'morning' | 'afternoon' | 'evening', SlotGridGroup['slots'][number][]> = { morning: [], afternoon: [], evening: [] };
        for (const slot of slots) {
            const start = new Date(slot.start_at);
            const label = toLabel(start, timezone);
            const master = anyMaster ? staff.find((person) => person.id === slot.staff_id) : undefined;
            byPart[slotPartOfDay(Number(formatInTimeZone(start, timezone, 'H')))].push({
                key: slotKey(slot),
                label,
                ariaLabel: master
                    ? t('booking.time.slotWithMaster', '{time}, мастер {name}').replace('{time}', label).replace('{name}', formatStaffName(master.full_name, locale))
                    : label,
            });
        }
        return [
            { key: 'morning', label: t('booking.time.morning', 'Утро'), slots: byPart.morning },
            { key: 'afternoon', label: t('booking.time.afternoon', 'День'), slots: byPart.afternoon },
            { key: 'evening', label: t('booking.time.evening', 'Вечер'), slots: byPart.evening },
        ];
    }, [slots, anyMaster, staff, timezone, locale, t]);

    let body: ReactNode;
    if (loading) {
        body = (
            <div className="space-y-3" aria-label={t('booking.time.loading', 'Ищем свободное время…')} role="status" data-testid="booking-slots-loading">
                <Skeleton className="h-7 w-full rounded-[4px]" />
                <div className="grid grid-cols-[86px_minmax(0,1fr)] py-2.5">
                    <span />
                    <div className="grid grid-cols-3 gap-1.5 min-[700px]:grid-cols-6">
                        {Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-11 rounded-[var(--radius-chip)]" />)}
                    </div>
                </div>
            </div>
        );
    } else if (error) {
        body = (
            <StepNotice
                tone="danger"
                title={t('booking.error.slotsTitle', 'Не удалось загрузить свободное время')}
                message={error}
                action={<Button type="button" size="sm" variant="outline" onClick={onRetry}>{t('booking.retry', 'Повторить')}</Button>}
                testId="booking-slots-error"
            />
        );
    } else if (slots.length === 0 && !hasMore) {
        body = <div className="space-y-2 py-1" data-testid="booking-no-slots">{empty}</div>;
    } else {
        body = (
            <div className="space-y-3">
                {strip ? (
                    <AvailabilityStrip
                        key={selectedDay}
                        size="big"
                        mask={strip.mask}
                        window={strip.window}
                        nowPosition={strip.nowPosition}
                        label={strip.label}
                        labelMode="visible"
                        animate
                        className="pb-1"
                    />
                ) : null}
                <SlotGrid
                    groups={groups}
                    selectedKey={selectedKey}
                    onSelect={(key) => {
                        const slot = slots.find((item) => slotKey(item) === key);
                        if (slot) onSelectSlot(slot);
                    }}
                />
                {hasMore ? (
                    <div className="space-y-2" aria-live="polite">
                        <p className="kz-type-caption text-[var(--text-secondary)]">
                            {t('booking.slots.partial', 'Показана часть мастеров и времени. Можно загрузить следующие варианты.')}
                        </p>
                        {moreError ? <p role="alert" className="kz-type-caption text-[var(--text-primary)]">{moreError}</p> : null}
                        <Button type="button" variant="outline" size="md" fullWidth disabled={loadingMore} isLoading={loadingMore} onClick={onLoadMore}>
                            {t('booking.slots.loadMore', 'Показать ещё мастеров и время')}
                        </Button>
                    </div>
                ) : null}
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div className="space-y-3">
                <ChoiceChips chips={chips} />
                {notices}
            </div>
            <div className="space-y-2">
                <p className="kz-type-caption text-[var(--text-muted)]" data-testid="booking-month">{monthCaption}</p>
                {/* Phones: the ribbon scrolls edge to edge, the first day aligned with the content. */}
                <DayStrip
                    days={days}
                    selectedKey={selectedDay || null}
                    onSelect={onSelectDay}
                    countsLoading={countsLoading}
                    ariaLabel={t('booking.time.days', 'Выберите день')}
                    className="max-sm:-mx-4! max-sm:px-4! max-sm:scroll-px-4"
                />
            </div>
            <section aria-labelledby="booking-day-heading" className="space-y-3">
                {heading ? (
                    <div className="flex items-baseline justify-between gap-3">
                        <h2 id="booking-day-heading" className="kz-type-headline min-w-0 text-[var(--text-primary)]" data-testid="booking-day-heading">{heading}</h2>
                        {countLabel ? (
                            <span className="kz-type-caption kz-tabular shrink-0 text-[var(--text-muted)]" data-testid="booking-day-count">{countLabel}</span>
                        ) : null}
                    </div>
                ) : null}
                {body}
            </section>
        </div>
    );
}

/** The nearest-day text button («Ближайшее: чт, 10 декабря»). */
export function NearestDayButton({ day, onSelect, locale, t, label }: {
    day: string;
    onSelect: (day: string) => void;
    locale: FlowLocale;
    t: T;
    label?: string;
}) {
    return (
        <Button type="button" variant="ghost" size="md" className="-ml-3 font-semibold text-[var(--accent-text)]" onClick={() => onSelect(day)} data-testid="booking-nearest-day">
            {label ?? t('booking.time.nearest', 'Ближайшее: {day}').replace('{day}', dayName(day, locale))}
        </Button>
    );
}

/** Existing visits of the signed-in client on the chosen day (a warning) or a failed check (with a retry). */
export function ExistingVisitsNotice({ count, failed, onRetry, t }: { count: number | null; failed: boolean; onRetry: () => void; t: T }) {
    if (failed) {
        return (
            <AlertBanner
                variant="warning"
                compact
                title={t('booking.existingBookings.checkFailedTitle', 'Не удалось проверить ваши записи на этот день')}
                message={t('booking.existingBookings.checkFailed', 'Возможно, у вас уже есть запись на этот день. Повторите проверку или посмотрите свои записи в личном кабинете.')}
                action={<Button type="button" size="sm" variant="outline" onClick={onRetry}>{t('booking.retry', 'Повторить')}</Button>}
            />
        );
    }
    if (!count) return null;
    return (
        <AlertBanner
            variant="warning"
            compact
            title={t('booking.existingBookings.title', 'У вас уже есть запись на этот день')}
            message={count === 1
                ? t('booking.existingBookings.warning.one', 'У вас уже есть одна активная запись в этом заведении на выбранный день.')
                : t('booking.existingBookings.warning.many', 'Активных записей в этом заведении на выбранный день: {count}.').replace('{count}', String(count))}
        />
    );
}
