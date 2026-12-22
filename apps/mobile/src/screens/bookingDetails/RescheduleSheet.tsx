import { useEffect, useMemo, useState } from 'react';
import { formatInTimeZone } from 'date-fns-tz';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';

import { formatTimeSlot } from '@shared-client/formatters';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import Button from '../../components/ui/Button';
import DayStrip from '../../components/ui/DayStrip';
import ErrorState from '../../components/ui/ErrorState';
import Sheet from '../../components/ui/Sheet';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import SlotGrid, { type SlotGridGroup } from '../../components/ui/SlotGrid';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, tabular, typeScale } from '../../constants/theme';
import { translatePlural, useLanguage } from '../../i18n';
import { loadRescheduleSlots, rescheduleDays, rescheduleInitialDay, type RescheduleTarget } from '../../lib/bookingReschedule';
import { usePublicWorkLocations, workingDaysOf } from '../../lib/workingDays';
import { formatBookingDateLabel } from '../booking/bookingFormat';
import { groupSlotsByPartOfDay } from '../booking/BookingStep5Time';
import { dayHeading, dayStripItems, monthCaption } from '../booking/timeStepModel';
import { rescheduleNearestDay, rescheduleOpeningDay, useRescheduleDayCounts } from './useRescheduleDayCounts';

type Props = {
    visible: boolean;
    /** The booking's service ids (details `service_ids`) for the day counts. */
    serviceIds?: readonly string[] | null;
    target: RescheduleTarget;
    timeZone?: string | null;
    isSubmitting: boolean;
    onClose: () => void;
    onConfirm: (startAt: string) => void;
};

/**
 * «Перенести запись» (direction C §5.6): the ribbon of «Время» with package S counts for the booking's
 * master, branch and services (the chosen day's bar is the live number of times), the day heading with
 * the count, and the C slot grid in Утро / День / Вечер rows. The booking keeps its staff, branch and
 * services; slots and the reschedule call are unchanged (get_free_slots_complex_day_v1, POST
 * /api/bookings/[id]/reschedule). Without counts the days come from the master's work schedule.
 * Keep it mounted and drive `visible`, so the sheet animates out.
 */
export function RescheduleSheet({ visible, serviceIds, target, timeZone, isSubmitting, onClose, onConfirm }: Props) {
    const { t, locale } = useLanguage();
    const tz = resolveBusinessTimeZone(timeZone);
    const days = useMemo(() => rescheduleDays(tz), [tz]);
    const today = days[0];
    // The master's working days at the booking's branch (when the server knows them all).
    const workLocations = usePublicWorkLocations(visible ? target.bizId : null, days[0], days[days.length - 1]);
    const workingDays = useMemo(
        () => workingDaysOf(workLocations.data, { branchId: target.branchId, staffIds: [target.staffId] }),
        [workLocations.data, target.branchId, target.staffId],
    );
    const isWorkingDay = (value: string) => !workingDays || workingDays.has(value);
    const dayCounts = useRescheduleDayCounts({ serviceIds, target, from: today, enabled: visible });
    const counts = dayCounts.counts;

    const bookingDay = formatInTimeZone(new Date(target.startAt), tz, 'yyyy-MM-dd');
    // Until a day is tapped the sheet follows the booking's day (or the next day with free time).
    const [chosenDay, setChosenDay] = useState<string | null>(null);
    const [selected, setSelected] = useState<string | null>(null);
    useEffect(() => {
        if (!visible) return;
        setChosenDay(null);
        setSelected(null);
    }, [visible]);
    const baseDay = rescheduleInitialDay(days, bookingDay, workingDays);
    const day = chosenDay ?? rescheduleOpeningDay(days, baseDay, counts, isWorkingDay);
    // Wait for the counts before reading slots, so the opening day does not jump under the grid.
    const waitingForDay = !chosenDay && dayCounts.isLoading;

    const slotsQuery = useQuery({
        queryKey: ['reschedule-slots', target.bizId, target.staffId, target.branchId, target.startAt, target.endAt, day],
        queryFn: () => loadRescheduleSlots(target, day),
        enabled: visible && !waitingForDay,
        staleTime: 0,
    });
    const slots = slotsQuery.data ?? [];
    const slotsReady = !waitingForDay && !slotsQuery.isLoading && !slotsQuery.isError && !!slotsQuery.data;
    // The ribbon never contradicts the grid: the chosen day's bar is the number of buttons below.
    const live = slotsReady ? { day, count: slots.length } : null;
    const dayItems = dayStripItems({
        dates: days,
        today,
        locale,
        t,
        counts,
        countsLoading: dayCounts.isLoading,
        isDayOff: (value) => !isWorkingDay(value),
        live,
    });

    const parts = groupSlotsByPartOfDay(slots, tz);
    const groups: SlotGridGroup[] = (['morning', 'afternoon', 'evening'] as const)
        .filter((part) => parts[part].length > 0)
        .map((part) => ({
            key: part,
            label: t(`booking.time.${part}`),
            slots: parts[part].map((slot) => ({ key: slot.start_at, label: formatTimeSlot(slot.start_at, tz) })),
        }));
    const nearest = slotsReady && slots.length === 0 ? rescheduleNearestDay(days, day, counts) : null;

    const pickDay = (value: string) => {
        setChosenDay(value);
        setSelected(null);
    };
    const close = () => {
        if (!isSubmitting) onClose();
    };

    let slotsBlock;
    if (waitingForDay || slotsQuery.isLoading) {
        slotsBlock = (
            <View style={styles.skeletonGrid} accessibilityLabel={t('cabinet.details.rescheduleLoading')} testID="reschedule-loading">
                {Array.from({ length: 8 }, (_, index) => (
                    <SkeletonBlock key={index} width="31%" height={MIN_TOUCH_TARGET} radius={radii.chip} />
                ))}
            </View>
        );
    } else if (slotsQuery.isError) {
        slotsBlock = (
            <ErrorState
                compact
                title={t('cabinet.details.rescheduleLoadError')}
                retryLabel={t('cabinet.ui.retry')}
                onRetry={() => void slotsQuery.refetch()}
                testID="reschedule-error"
            />
        );
    } else if (slots.length === 0) {
        slotsBlock = (
            <View style={styles.empty} testID="reschedule-empty">
                <Text style={styles.emptyText} accessibilityLiveRegion="polite">{t('cabinet.details.rescheduleEmpty')}</Text>
                {nearest ? (
                    <Button
                        title={t('booking.time.nearest', { day: dayName(nearest, locale) })}
                        onPress={() => pickDay(nearest)}
                        variant="ghost"
                        size="sm"
                        testID="reschedule-nearest"
                    />
                ) : null}
            </View>
        );
    } else {
        slotsBlock = (
            <SlotGrid groups={groups} value={selected} onChange={setSelected} columns={3} layout="rows" testID="reschedule-slot" />
        );
    }

    return (
        <Sheet
            visible={visible}
            onClose={close}
            title={t('cabinet.details.rescheduleTitle')}
            scrollable={false}
            contentStyle={styles.content}
            testID="reschedule-sheet"
        >
            <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll} contentContainerStyle={styles.scrollContent}>
                <Text style={styles.hint}>{t('cabinet.details.rescheduleHint')}</Text>
                <View style={styles.days}>
                    <Text style={styles.month} testID="reschedule-month">{monthCaption(days, locale)}</Text>
                    <DayStrip
                        days={dayItems}
                        value={day}
                        onChange={pickDay}
                        accessibilityLabel={t('cabinet.details.rescheduleDay')}
                        testID="reschedule-day"
                    />
                </View>
                <View style={styles.dayBlock}>
                    <View style={styles.headingRow}>
                        <Text style={styles.heading} accessibilityRole="header" testID="reschedule-day-heading">{dayHeading(day, locale)}</Text>
                        {slotsReady && slots.length > 0 ? (
                            <Text style={styles.count} testID="reschedule-day-count">
                                {translatePlural(t, 'booking.time.freeCount', slots.length)}
                            </Text>
                        ) : null}
                    </View>
                    {slotsBlock}
                </View>
            </ScrollView>

            <View style={styles.actions}>
                <View style={styles.action}>
                    <Button
                        title={t('cabinet.details.rescheduleKeep')}
                        variant="outline"
                        size="lg"
                        onPress={close}
                        disabled={isSubmitting}
                        fullWidth
                    />
                </View>
                <View style={styles.action}>
                    <Button
                        title={t('cabinet.details.rescheduleConfirm')}
                        size="lg"
                        onPress={() => { if (selected) onConfirm(selected); }}
                        disabled={!selected || isSubmitting}
                        loading={isSubmitting}
                        fullWidth
                        testID="reschedule-confirm"
                    />
                </View>
            </View>
        </Sheet>
    );
}

function dayName(day: string, locale: Parameters<typeof formatBookingDateLabel>[1]) {
    const label = formatBookingDateLabel(day, locale);
    return `${label.weekday}, ${label.dayMonth}`;
}

const styles = StyleSheet.create({
    content: { flexShrink: 1, gap: space.md },
    scroll: { flexShrink: 1 },
    scrollContent: { gap: space.lg, paddingBottom: space.xs },
    hint: { ...typeScale.caption, color: colors.text.secondary },
    days: { gap: space.sm },
    month: { ...typeScale.caption, color: colors.text.tertiary },
    dayBlock: { gap: space.md },
    headingRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.md },
    heading: { ...typeScale.headline, color: colors.text.primary, flexShrink: 1 },
    count: { ...typeScale.caption, color: colors.text.tertiary, ...tabular },
    skeletonGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    empty: { alignItems: 'flex-start', gap: space.sm, paddingVertical: space.sm },
    emptyText: { ...typeScale.body, color: colors.text.secondary },
    actions: { flexDirection: 'row', gap: space.md },
    action: { flex: 1 },
});
