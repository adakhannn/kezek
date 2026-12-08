'use client';

import { formatInTimeZone } from 'date-fns-tz';
import { useMemo, type ReactNode } from 'react';

import type { Slot, Staff } from '../types';

import { StepNotice } from './ChoiceSteps';
import { dayName, dayParts, shortMonth, type FlowLocale } from './bookingFormat';

import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { DayStrip, type DayStripDay } from '@/components/ui/DayStrip';
import { Skeleton } from '@/components/ui/Skeleton';
import { SlotGrid, slotPartOfDay, type SlotGridGroup } from '@/components/ui/SlotGrid';
import { formatStaffName } from '@/lib/i18nHelpers';
import { toLabel } from '@/lib/time';

type T = (key: string, fallback?: string) => string;

/** A slot's key in the grid: start and master, so «any master» times stay tied to who serves them. */
export function slotKey(slot: Pick<Slot, 'start_at' | 'staff_id'>): string {
    return `${slot.start_at}|${slot.staff_id}`;
}

/** «Любой мастер» shows one button per time (the first master free then); a chosen master's list is as is. */
export function slotsForGrid(slots: Slot[], anyMaster: boolean): Slot[] {
    if (!anyMaster) return slots;
    const seen = new Set<number>();
    return slots.filter((slot) => {
        const time = Date.parse(slot.start_at);
        if (seen.has(time)) return false;
        seen.add(time);
        return true;
    });
}

type TimeStepProps = {
    days: string[];
    todayStr: string;
    selectedDay: string;
    /** Days the master (or any master) works at the branch; null = unknown, no day is marked. */
    workingDays: Set<string> | null;
    onSelectDay: (day: string) => void;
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
    /** «Ближайшее» under an empty day (a text button), or a searching / nothing line. */
    emptyDayAction?: ReactNode;
    /** Banners above the strip (rebook notices, existing bookings on the day). */
    notices?: ReactNode;
    locale: FlowLocale;
    t: T;
};

/**
 * Step «Время» (client design §4.4): the day strip over free times grouped Утро / День / Вечер. A day
 * the master does not work is disabled (struck number, the meaning in its label). An empty day says
 * «На этот день мест нет» with a way to the nearest day.
 */
export function TimeStep({
    days, todayStr, selectedDay, workingDays, onSelectDay, slots, selectedKey, onSelectSlot, loading, error, onRetry,
    anyMaster, staff, timezone, hasMore, loadingMore, moreError, onLoadMore, emptyDayAction, notices, locale, t,
}: TimeStepProps) {
    const stripDays = useMemo<DayStripDay[]>(() => days.map((day, index) => {
        const parts = dayParts(day, locale);
        const name = [day === todayStr ? t('booking.time.today', 'Сегодня') : null, parts.weekday, parts.dayMonth].filter(Boolean).join(', ');
        const off = !!workingDays && !workingDays.has(day);
        return {
            key: day,
            weekday: parts.weekday,
            day: String(parts.day),
            month: index === 0 || parts.day === 1 ? shortMonth(day, locale) : undefined,
            disabled: off && day !== selectedDay,
            ariaLabel: off ? t('booking.time.dayOff', '{day}, нет свободного времени').replace('{day}', name) : name,
        };
    }), [days, todayStr, workingDays, selectedDay, locale, t]);

    const shown = useMemo(() => slotsForGrid(slots, anyMaster), [slots, anyMaster]);
    const groups = useMemo<SlotGridGroup[]>(() => {
        const byPart: Record<'morning' | 'afternoon' | 'evening', SlotGridGroup['slots'][number][]> = { morning: [], afternoon: [], evening: [] };
        for (const slot of shown) {
            const start = new Date(slot.start_at);
            const label = toLabel(start, timezone);
            const master = anyMaster ? staff.find((person) => person.id === slot.staff_id) : undefined;
            byPart[slotPartOfDay(Number(formatInTimeZone(start, timezone, 'H')))].push({
                key: slotKey(slot),
                label,
                ariaLabel: master ? `${label}, ${formatStaffName(master.full_name, locale)}` : label,
            });
        }
        return [
            { key: 'morning', label: t('booking.time.morning', 'Утро'), slots: byPart.morning },
            { key: 'afternoon', label: t('booking.time.afternoon', 'День'), slots: byPart.afternoon },
            { key: 'evening', label: t('booking.time.evening', 'Вечер'), slots: byPart.evening },
        ];
    }, [shown, anyMaster, staff, timezone, locale, t]);

    let body: ReactNode;
    if (loading) {
        body = (
            <div className="grid grid-cols-4 gap-2 lg:grid-cols-6" aria-label={t('booking.time.loading', 'Ищем свободное время…')} role="status" data-testid="booking-slots-loading">
                {Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-11 rounded-[var(--radius-control)]" />)}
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
    } else if (shown.length === 0 && !hasMore) {
        body = (
            <div className="space-y-2 py-2" data-testid="booking-no-slots">
                <p className="text-[15px] font-semibold leading-5 text-[var(--text-primary)]">{t('booking.time.noSlots', 'На этот день мест нет')}</p>
                {emptyDayAction}
            </div>
        );
    } else {
        body = (
            <div className="space-y-4">
                <SlotGrid
                    groups={groups}
                    selectedKey={selectedKey}
                    onSelect={(key) => {
                        const slot = shown.find((item) => slotKey(item) === key);
                        if (slot) onSelectSlot(slot);
                    }}
                />
                {hasMore ? (
                    <div className="space-y-2" aria-live="polite">
                        <p className="text-[13px] leading-[18px] text-[var(--text-secondary)]">
                            {t('booking.slots.partial', 'Показана часть мастеров и времени. Можно загрузить следующие варианты.')}
                        </p>
                        {moreError ? <p role="alert" className="text-[13px] text-[var(--text-primary)]">{moreError}</p> : null}
                        <Button type="button" variant="outline" size="md" disabled={loadingMore} isLoading={loadingMore} onClick={onLoadMore}>
                            {t('booking.slots.loadMore', 'Показать ещё мастеров и время')}
                        </Button>
                    </div>
                ) : null}
            </div>
        );
    }

    return (
        <div className="space-y-4">
            {notices}
            <DayStrip
                days={stripDays}
                selectedKey={selectedDay}
                onSelect={onSelectDay}
                ariaLabel={t('booking.time.days', 'Выберите день')}
            />
            {body}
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
        <Button type="button" variant="ghost" size="md" className="-ml-3 text-[var(--accent-text)]" onClick={() => onSelect(day)} data-testid="booking-nearest-day">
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
