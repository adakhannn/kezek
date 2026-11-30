'use client';

import { BookingEmptyState } from '../BookingEmptyState';
import type { Slot, Staff } from '../types';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { formatStaffName } from '@/lib/i18nHelpers';
import { toLabel } from '@/lib/time';

function formatVisitDuration(totalMin: number, t: (key: string, fallback?: string) => string): string {
    if (totalMin <= 0) return '';
    const hours = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    if (hours > 0 && mins > 0) {
        return t('booking.duration.hoursMinutesValue', '{hours} ч {minutes} мин')
            .replace('{hours}', String(hours))
            .replace('{minutes}', String(mins));
    }
    if (hours > 0) {
        return t('booking.duration.hoursValue', '{hours} ч').replace('{hours}', String(hours));
    }
    return t('booking.duration.minutesValue', '{minutes} мин').replace('{minutes}', String(mins));
}

type SlotPickerProps = {
    slots: Slot[];
    selectedSlot: Date | null;
    onSelect: (date: Date, staffId: string) => void;
    loading: boolean;
    error: string | null;
    dayStr: string | null;
    dayLabel: string;
    staffId: string | null;
    staff: Staff[];
    serviceId: string | null;
    servicesFiltered: Array<{ id: string }>;
    serviceStaff: Array<{ service_id: string; staff_id: string; is_active: boolean }> | null;
    totalDurationMin?: number;
    isAuthed: boolean;
    clientBookingsCount: number | null;
    clientBookingsLoading: boolean;
    /** The existing-bookings check failed: the client is told, not left without the warning (FE-08). */
    clientBookingsFailed?: boolean;
    onRetryClientBookings?: () => void;
    bookingLoading: boolean;
    onRetry?: () => void;
    hasMore?: boolean;
    loadingMore?: boolean;
    moreError?: string | null;
    onLoadMore?: () => void;
};

export function SlotPicker({
    slots,
    selectedSlot,
    onSelect,
    loading,
    error,
    dayStr,
    dayLabel,
    staffId,
    staff,
    serviceId,
    servicesFiltered,
    serviceStaff,
    totalDurationMin,
    isAuthed,
    clientBookingsCount,
    clientBookingsLoading,
    clientBookingsFailed = false,
    onRetryClientBookings,
    bookingLoading,
    onRetry,
    hasMore = false,
    loadingMore = false,
    moreError,
    onLoadMore,
}: SlotPickerProps) {
    const { t, locale } = useLanguage();
    const formatName = (name: string) => formatStaffName(name, locale);

    const isServiceValid = serviceId && servicesFiltered.some((service) => service.id === serviceId);
    const showServiceError =
        serviceId && staffId && !loading && slots.length === 0 && serviceStaff !== null && !isServiceValid && !error;

    return (
        <div className="space-y-4">
            {dayStr ? (
                <div className="rounded-[20px] border border-[var(--border-subtle)] bg-[var(--surface-emphasis)] px-4 py-3">
                    <div className="type-label text-[var(--text-primary)]">
                        {t('booking.step5.selectedDate', 'Выбранная дата:')} {dayLabel}
                    </div>
                    <div className="type-caption mt-1 text-[var(--text-secondary)]">
                        {t('booking.step5.description', 'Остаётся выбрать удобное время. После этого поток продолжит подтверждение записи.')}
                    </div>
                </div>
            ) : null}

            {showServiceError ? (
                <BookingEmptyState
                    type="warning"
                    title={t('booking.step5.masterNoService', 'Выбранный мастер не выполняет эту услугу')}
                    message={t('booking.step5.masterNoServiceHint', 'Вернитесь к предыдущему шагу и выберите другого мастера или другую услугу.')}
                />
            ) : null}

            {isAuthed && !clientBookingsLoading && clientBookingsCount && clientBookingsCount > 0 ? (
                <AlertBanner
                    variant="warning"
                    title={t('booking.existingBookings.title', 'У вас уже есть запись на этот день')}
                    message={
                        clientBookingsCount === 1
                            ? t('booking.existingBookings.warning.one', 'У вас уже есть одна активная запись в этом заведении на выбранный день.')
                            : t('booking.existingBookings.warning.many', 'Активных записей в этом заведении на выбранный день: {count}.')
                                .replace('{count}', String(clientBookingsCount))
                    }
                />
            ) : null}

            {isAuthed && !clientBookingsLoading && clientBookingsFailed ? (
                <AlertBanner
                    variant="warning"
                    compact
                    title={t('booking.existingBookings.checkFailedTitle', 'Не удалось проверить ваши записи на этот день')}
                    message={t('booking.existingBookings.checkFailed', 'Возможно, у вас уже есть запись на этот день. Повторите проверку или посмотрите свои записи в личном кабинете.')}
                    action={
                        onRetryClientBookings ? (
                            <button
                                type="button"
                                onClick={onRetryClientBookings}
                                className="inline-flex min-h-[36px] items-center justify-center rounded-[var(--radius-sm)] border border-current px-3 py-1.5 text-xs font-medium transition-all hover:bg-white/20"
                            >
                                {t('booking.retry', 'Повторить')}
                            </button>
                        ) : undefined
                    }
                />
            ) : null}

            <div>
                <h3 className="type-label text-[var(--text-primary)]">
                    {t('booking.freeSlots', 'Свободное время')}
                </h3>
                <p className="type-caption mt-1 text-[var(--text-secondary)]">
                    {t('booking.step5.slotHint', 'Клик по времени сразу продолжит запись с выбранным слотом.')}
                </p>
            </div>

            {loading ? (
                <BookingEmptyState
                    type="loading"
                    title={t('booking.loadingSlots', 'Загружаем свободное время…')}
                    message={t('booking.loadingSlots', 'Загружаем свободное время…')}
                    hint={t('booking.loadingSlotsHint', 'Проверяем доступность выбранного дня, специалиста и услуг.')}
                />
            ) : null}

            {!loading && error ? (
                <BookingEmptyState
                    type="error"
                    title={t('booking.error.slotsTitle', 'Не удалось загрузить свободное время')}
                    message={error}
                    action={
                        onRetry ? (
                            <button
                                type="button"
                                onClick={onRetry}
                                className="inline-flex min-h-[36px] items-center justify-center rounded-[var(--radius-sm)] border border-current px-3 py-1.5 text-xs font-medium transition-all hover:bg-white/20"
                            >
                                {t('booking.retry', 'Повторить')}
                            </button>
                        ) : undefined
                    }
                />
            ) : null}

            {!loading && !error && !hasMore && slots.length === 0 ? (
                <BookingEmptyState
                    type="empty"
                    title={t('booking.empty.noSlotsTitle', 'Свободного времени пока нет')}
                    message={t('booking.empty.noSlots', 'На этот день нет свободного времени. Выберите другой день или мастера.')}
                    action={
                        onRetry ? (
                            <button
                                type="button"
                                onClick={onRetry}
                                className="inline-flex min-h-[36px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-default)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-all hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                            >
                                {t('booking.retry', 'Обновить')}
                            </button>
                        ) : undefined
                    }
                />
            ) : null}

            {!loading && !error && slots.length > 0 ? (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {slots.map((slot) => {
                        const date = new Date(slot.start_at);
                        const slotStaff = staff.find((person) => person.id === slot.staff_id);
                        const showStaffName = staffId === 'any' && slotStaff;
                        const isSelected = selectedSlot ? selectedSlot.getTime() === date.getTime() : false;

                        return (
                            <button
                                key={`${slot.start_at}-${slot.staff_id}`}
                                type="button"
                                disabled={bookingLoading}
                                data-testid="time-slot"
                                onClick={() => onSelect(date, slot.staff_id)}
                                aria-pressed={isSelected}
                                aria-label={`${toLabel(date)}${showStaffName && slotStaff ? `, ${formatName(slotStaff.full_name)}` : ''}`}
                                className={[
                                    'rounded-[22px] border px-4 py-4 text-left transition-all',
                                    isSelected
                                        ? 'border-[var(--accent-primary)] bg-[color:color-mix(in_srgb,var(--accent-primary)_10%,transparent)] shadow-[var(--shadow-sm)]'
                                        : 'border-[var(--border-subtle)] bg-[var(--surface-card)] hover:border-[var(--accent-primary)] hover:bg-[color:color-mix(in_srgb,var(--surface-card)_94%,transparent)]',
                                    bookingLoading ? 'cursor-not-allowed opacity-60' : '',
                                ].join(' ')}
                            >
                                <div className="flex items-start justify-between gap-3">
                                    <div>
                                        <div className="type-section-title text-[var(--text-primary)]">{toLabel(date)}</div>
                                        {totalDurationMin != null && totalDurationMin > 0 ? (
                                            <div className="type-caption mt-1 text-[var(--text-secondary)]">
                                                {formatVisitDuration(totalDurationMin, t)}
                                            </div>
                                        ) : null}
                                        {showStaffName && slotStaff ? (
                                            <div className="type-caption mt-1 text-[var(--text-secondary)]">
                                                {formatName(slotStaff.full_name)}
                                            </div>
                                        ) : null}
                                    </div>
                                    <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-emphasis)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)]">
                                        {bookingLoading ? t('booking.loading', 'Подождите') : t('booking.step5.choose', 'Выбрать')}
                                    </span>
                                </div>
                            </button>
                        );
                    })}
                </div>
            ) : null}
            {!loading && !error && hasMore ? (
                <div className="space-y-2" aria-live="polite">
                    <p className="type-caption text-[var(--text-secondary)]">
                        {t('booking.slots.partial', 'Показана часть мастеров и времени. Можно загрузить следующие варианты.')}
                    </p>
                    {moreError ? <p role="alert" className="type-caption text-[var(--text-primary)]">{moreError}</p> : null}
                    <button type="button" disabled={loadingMore || bookingLoading} onClick={onLoadMore}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-default)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] disabled:opacity-60">
                        {loadingMore ? t('booking.loadingSlots', 'Загружаем свободное время…') : t('booking.slots.loadMore', 'Показать ещё мастеров и время')}
                    </button>
                </div>
            ) : null}
        </div>
    );
}
