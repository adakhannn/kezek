import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { addDays } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import { formatTimeSlot } from '@shared-client/formatters';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import type { Slot } from '@shared-client/types';

import { useBooking } from '../../contexts/BookingContext';
import { colors } from '../../constants/colors';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { radii, space, typeScale } from '../../constants/theme';
import Button from '../../components/ui/Button';
import DayStrip, { type DayStripItem } from '../../components/ui/DayStrip';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import OfflineBanner from '../../components/ui/OfflineBanner';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import SlotGrid, { type SlotGridGroup } from '../../components/ui/SlotGrid';
import { useLanguage, type Translate } from '../../i18n';
import { RootStackParamList } from '../../navigation/types';
import { trackMobileEvent } from '../../lib/analytics';
import { workingDaysOf } from '../../lib/workingDays';
import { ANY_STAFF } from './bookingSelection';
import { BookingStepScreen, BookingSummary, bookingStepStyles } from './BookingStepLayout';
import { formatBookingDateLabel, formatBookingWhen, formatShortMonth } from './bookingFormat';
import { useBookingSessionUser } from './useBookingSessionUser';
import { useBookingStep4Dates } from './useBookingStep4Dates';
import { useBookingStep5Slots } from './useBookingStep5Slots';
import { useBookingWorkLocationsAnswer } from './useBookingWorkLocations';
import { useClientDayBookings } from './useClientDayBookings';
import { useNearestSlotDay } from './useNearestSlotDay';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

type TimeSlot = Slot & {
    start_at: string;
    end_at: string;
    staff_id: string;
    branch_id: string;
};

const slotKey = (slot: { staff_id: string; start_at: string }) => `${slot.staff_id}:${slot.start_at}`;

/** Morning before 12:00, afternoon before 17:00, evening after (in the business zone). */
export function groupSlotsByPartOfDay<T extends { start_at: string }>(slots: readonly T[], timeZone: string): { morning: T[]; afternoon: T[]; evening: T[] } {
    const groups = { morning: [] as T[], afternoon: [] as T[], evening: [] as T[] };
    for (const slot of slots) {
        const hour = Number(formatInTimeZone(new Date(slot.start_at), timeZone, 'H'));
        if (hour < 12) groups.morning.push(slot);
        else if (hour < 17) groups.afternoon.push(slot);
        else groups.evening.push(slot);
    }
    return groups;
}

/**
 * «Время» (client design §4.4, D1): the day strip and the free times on one screen. The strip opens on
 * the first day the master works (or the nearest free day of «Записаться снова»), selected; days off
 * are struck through. Times are grouped by part of day; the footer shows the chosen day and time.
 * Slot times are in the business's own zone (businesses.tz, ARCH-11).
 */
export default function BookingStep5Time() {
    const navigation = useNavigation<NavigationProp>();
    const { bookingData, setSelectedDate, setSelectedSlot, setRebookNearestDay } = useBooking();
    const tz = resolveBusinessTimeZone(bookingData.business?.tz);
    const { t } = useLanguage();
    const { dates, todayInTz, formatDateLabel } = useBookingStep4Dates(bookingData.business?.tz);
    const isAny = bookingData.staffId === ANY_STAFF;

    // With the explicit schedules the server lists every working day: the others are days off of
    // the chosen master (any master of the branch for «Любой мастер») and have no free time.
    const workLocations = useBookingWorkLocationsAnswer(bookingData.business?.id, bookingData.business?.tz);
    const workingDays = workingDaysOf(workLocations.data, {
        branchId: bookingData.branchId,
        staffIds: bookingData.staffId && !isAny ? [bookingData.staffId] : null,
    });
    const isDayOff = (date: string) => !!workingDays && !workingDays.has(date);

    // «Записаться снова» (docs/REBOOK.md): the step opens at the master's nearest day with free time.
    const rebook = bookingData.rebook;
    const nearestStatus = useNearestSlotDay({
        enabled: !!rebook?.searchDay,
        bizId: bookingData.business?.id,
        branchId: bookingData.branchId,
        staffId: bookingData.staffId,
        serviceIds: bookingData.serviceIds,
        totalDurationMin: totalDuration(bookingData),
        fromDay: todayInTz,
        onResult: setRebookNearestDay,
    });
    const searchingDay = nearestStatus === 'searching';

    // No day yet (or one that is not offered): the first working day, selected — not just outlined.
    const selectedDate = bookingData.selectedDate;
    const firstOpenDay = dates.find((date) => !isDayOff(date)) ?? null;
    const needsDay = !selectedDate || !dates.includes(selectedDate) || isDayOff(selectedDate);
    useEffect(() => {
        if (searchingDay || workLocations.isLoading || !needsDay || !firstOpenDay) return;
        if (firstOpenDay !== selectedDate) setSelectedDate(firstOpenDay);
    }, [searchingDay, workLocations.isLoading, needsDay, firstOpenDay, selectedDate, setSelectedDate]);

    const {
        slots,
        domainErrorMessage,
        isLoading: slotsLoading,
        refetch,
        showOfflineBanner,
        hasMore,
        loadMore,
        loadingMore,
        loadMoreFailed,
        worksElsewhere,
    } = useBookingStep5Slots(bookingData);
    const isLoading = slotsLoading || searchingDay || (!selectedDate && !!firstOpenDay);
    const { userId } = useBookingSessionUser();
    const dayBookings = useClientDayBookings({
        bizId: bookingData.business?.id,
        day: selectedDate,
        timeZone: bookingData.business?.tz,
        userId,
    });
    const dayBookingsCount = dayBookings.data ?? 0;
    const selectedDayLabel = selectedDate ? (() => {
        const label = formatBookingDateLabel(selectedDate, t.locale);
        return `${label.weekday}, ${label.dayMonth}`;
    })() : null;

    const days: DayStripItem[] = useMemo(() => dates.map((date, index) => {
        const label = formatDateLabel(date);
        const available = !isDayOff(date);
        const name = [date === todayInTz ? t('booking.step4.today') : null, label.weekday, label.dayMonth].filter(Boolean).join(', ');
        return {
            key: date,
            weekday: label.weekday,
            day: String(label.day),
            month: index === 0 || label.day === 1 ? formatShortMonth(date, t.locale) : undefined,
            available,
            accessibilityLabel: available ? name : t('booking.time.dayUnavailable', { day: name }),
        };
        // isDayOff reads workingDays, which changes with the work locations.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [dates.join(','), workingDays, t, todayInTz]);

    const staffName = (staffId: string) =>
        bookingData.staff.find((person) => person.id === staffId)?.full_name ?? null;
    const typedSlots = (slots ?? []) as TimeSlot[];
    const parts = groupSlotsByPartOfDay(typedSlots, tz);
    const groups: SlotGridGroup[] = (['morning', 'afternoon', 'evening'] as const)
        .filter((part) => parts[part].length > 0)
        .map((part) => ({
            key: part,
            label: t(`booking.time.${part}`),
            slots: parts[part].map((slot) => {
                const time = formatTimeSlot(slot.start_at, tz);
                const master = isAny ? staffName(slot.staff_id) : null;
                return { key: slotKey(slot), label: time, caption: master, accessibilityLabel: master ? `${time}, ${master}` : time };
            }),
        }));
    const selectedKey = bookingData.selectedSlot ? slotKey(bookingData.selectedSlot) : null;
    const hasSlots = typedSlots.length > 0;

    const handleSelectDate = (date: string) => {
        setSelectedDate(date);
        if (bookingData.business?.id) {
            trackMobileEvent({
                eventType: 'booking_flow_step',
                bizId: bookingData.business.id,
                branchId: bookingData.branchId ?? undefined,
                metadata: { step: 'date' },
            });
        }
    };

    const handleSelectSlot = (key: string) => {
        const slot = typedSlots.find((item) => slotKey(item) === key);
        if (!slot) return;
        setSelectedSlot(slot);
        if (bookingData.business?.id) {
            trackMobileEvent({
                eventType: 'booking_flow_step',
                bizId: bookingData.business.id,
                branchId: bookingData.branchId ?? undefined,
                bookingId: undefined,
                metadata: { step: 'slot' },
            });
        }
    };

    const handleNext = () => {
        if (bookingData.selectedSlot) navigation.navigate('BookingStep6Confirm');
    };

    const nextOpenDay = selectedDate ? dates.find((date) => date > selectedDate && !isDayOff(date)) ?? null : null;
    const retry = () => void refetch();

    let slotsBlock: ReactNode;
    if (isLoading) {
        slotsBlock = (
            <View accessibilityLabel={t('booking.step5.loading')} style={styles.skeleton} testID="booking-slots-loading">
                {Array.from({ length: 8 }, (_, index) => (
                    <SkeletonBlock key={index} width="22%" height={MIN_TOUCH_TARGET} radius={radii.md} />
                ))}
            </View>
        );
    } else if (hasSlots) {
        slotsBlock = (
            <SlotGrid
                groups={groups}
                value={selectedKey}
                onChange={handleSelectSlot}
                columns={isAny ? 3 : 4}
                testID="booking-slot"
            />
        );
    } else if (showOfflineBanner || domainErrorMessage) {
        // The strip stays; the times failed to load.
        slotsBlock = (
            <ErrorState
                compact
                title={domainErrorMessage ?? undefined}
                message={domainErrorMessage ? t('booking.step5.errorHint') : undefined}
                retryLabel={t('booking.retry')}
                onRetry={retry}
                testID="booking-slots-error"
            />
        );
    } else if (worksElsewhere) {
        slotsBlock = (
            <View style={styles.empty} testID="booking-slots-elsewhere">
                <Text style={styles.emptyTitle}>{t('booking.step5.otherBranchTitle')}</Text>
                <Text style={styles.emptyText}>{t('booking.step5.otherBranchMessage')}</Text>
                <NearestDayAction
                    key={selectedDate}
                    isAny={isAny}
                    fromDay={selectedDate}
                    nextOpenDay={nextOpenDay}
                    onSelect={handleSelectDate}
                />
            </View>
        );
    } else if (!hasMore) {
        slotsBlock = (
            <View style={styles.empty} testID="booking-slots-empty">
                <Text style={styles.emptyTitle} accessibilityLiveRegion="polite">{t('booking.time.noSlots')}</Text>
                <NearestDayAction
                    key={selectedDate}
                    isAny={isAny}
                    fromDay={selectedDate}
                    nextOpenDay={nextOpenDay}
                    onSelect={handleSelectDate}
                />
            </View>
        );
    }

    const summaryText = selectedDate && bookingData.selectedSlot
        ? formatBookingWhen(selectedDate, bookingData.selectedSlot, tz, t.locale)
        : null;

    return (
        <BookingStepScreen
            step="time"
            next={hasSlots ? {
                title: t('booking.nav.next'),
                onPress: handleNext,
                disabled: !bookingData.selectedSlot,
                testID: 'booking-next',
            } : undefined}
            summary={summaryText ? <BookingSummary text={summaryText} testID="booking-time-summary" /> : null}
        >
            <DayStrip
                days={days}
                value={selectedDate || null}
                onChange={handleSelectDate}
                accessibilityLabel={t('booking.time.days')}
                testID="booking-day"
            />

            {searchingDay ? (
                <FeedbackBanner variant="info" compact message={t('booking.rebook.searching')} style={bookingStepStyles.banner} />
            ) : null}
            {rebook?.nearestDay && rebook.nearestDay === selectedDate && selectedDayLabel ? (
                <View testID="rebook-found-day">
                    <FeedbackBanner
                        variant="success"
                        compact
                        message={t('booking.rebook.foundDay', { day: selectedDayLabel })}
                        style={bookingStepStyles.banner}
                    />
                </View>
            ) : null}
            {rebook?.nearestDay === null ? (
                <View testID="rebook-nothing-soon">
                    <FeedbackBanner variant="warning" compact message={t('booking.rebook.nothingSoon')} style={bookingStepStyles.banner} />
                </View>
            ) : null}

            {showOfflineBanner && hasSlots ? <OfflineBanner onRetry={retry} style={bookingStepStyles.banner} /> : null}

            {/* C8: a reminder only; another booking on the same day is still allowed (web SlotPicker). */}
            {userId && dayBookingsCount > 0 ? (
                <FeedbackBanner
                    variant="warning"
                    title={t('booking.existingBookings.title')}
                    message={
                        dayBookingsCount === 1
                            ? t('booking.existingBookings.single')
                            : t('booking.existingBookings.several', { count: dayBookingsCount })
                    }
                    style={bookingStepStyles.banner}
                />
            ) : null}
            {userId && dayBookings.isError ? (
                <FeedbackBanner
                    variant="warning"
                    compact
                    title={t('booking.existingBookings.checkFailedTitle')}
                    message={t('booking.existingBookings.checkFailed')}
                    action={
                        <Button
                            title={t('booking.retry')}
                            onPress={() => {
                                void dayBookings.refetch();
                            }}
                            loading={dayBookings.isFetching}
                            variant="outline"
                            size="sm"
                        />
                    }
                    style={bookingStepStyles.banner}
                />
            ) : null}

            {slotsBlock}

            {!isLoading && hasMore ? (
                <View style={styles.loadMore}>
                    <Text style={styles.loadMoreHint}>{t('booking.step5.partial')}</Text>
                    {loadMoreFailed ? (
                        <Text style={styles.loadMoreError} accessibilityLiveRegion="polite">
                            {t('booking.step5.loadMoreFailed')}
                        </Text>
                    ) : null}
                    <Button
                        title={t('booking.step5.loadMore')}
                        onPress={loadMore}
                        loading={loadingMore}
                        variant="outline"
                        fullWidth
                    />
                </View>
            ) : null}
        </BookingStepScreen>
    );
}

function totalDuration(bookingData: { serviceIds: string[]; services: { id: string; duration_min: number }[] }) {
    return bookingData.serviceIds.reduce(
        (sum, id) => sum + (bookingData.services.find((service) => service.id === id)?.duration_min ?? 0),
        0,
    );
}

function dayName(t: Translate, day: string) {
    const label = formatBookingDateLabel(day, t.locale);
    return `${label.weekday}, ${label.dayMonth}`;
}

/**
 * The way out of a day without free time: «Ближайшее: чт, 10 декабря» for one master (the same read-only
 * search as «Записаться снова», from the next day, two weeks ahead), «Следующий день» for any master.
 * Keyed by the day, so each empty day searches once.
 */
function NearestDayAction({ isAny, fromDay, nextOpenDay, onSelect }: {
    isAny: boolean;
    fromDay: string;
    nextOpenDay: string | null;
    onSelect: (day: string) => void;
}) {
    const { t } = useLanguage();
    const { bookingData } = useBooking();
    const [found, setFound] = useState<string | null>(null);
    const searchFrom = fromDay ? formatInTimeZone(addDays(new Date(`${fromDay}T12:00:00Z`), 1), 'UTC', 'yyyy-MM-dd') : '';
    const status = useNearestSlotDay({
        enabled: !isAny && !!fromDay,
        bizId: bookingData.business?.id,
        branchId: bookingData.branchId,
        staffId: bookingData.staffId,
        serviceIds: bookingData.serviceIds,
        totalDurationMin: totalDuration(bookingData),
        fromDay: searchFrom,
        onResult: setFound,
    });

    if (isAny) {
        if (!nextOpenDay) return null;
        return (
            <Button
                title={t('booking.time.nextDay')}
                onPress={() => onSelect(nextOpenDay)}
                variant="ghost"
                size="sm"
                testID="booking-next-day"
            />
        );
    }
    if (status === 'searching') {
        return <Text style={styles.emptyText} accessibilityLiveRegion="polite">{t('booking.rebook.searching')}</Text>;
    }
    if (status === 'found' && found) {
        return (
            <Button
                title={t('booking.time.nearest', { day: dayName(t, found) })}
                onPress={() => onSelect(found)}
                variant="ghost"
                size="sm"
                testID="booking-nearest-day"
            />
        );
    }
    if (status === 'none') {
        return <Text style={styles.emptyText}>{t('booking.rebook.nothingSoon')}</Text>;
    }
    return null;
}

const styles = StyleSheet.create({
    skeleton: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    empty: { alignItems: 'flex-start', gap: space.sm, paddingVertical: space.md },
    emptyTitle: { ...typeScale.bodyStrong, color: colors.text.primary },
    emptyText: { ...typeScale.callout, color: colors.text.secondary },
    loadMore: { gap: space.sm },
    loadMoreHint: { ...typeScale.caption, color: colors.text.secondary, textAlign: 'center' },
    loadMoreError: { ...typeScale.caption, color: colors.tone.danger.fg, textAlign: 'center' },
});
