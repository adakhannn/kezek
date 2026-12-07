import { useMemo, useState } from 'react';
import { formatInTimeZone } from 'date-fns-tz';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';

import { formatTimeSlot } from '@shared-client/formatters';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import Button from '../../components/ui/Button';
import DayStrip, { type DayStripItem } from '../../components/ui/DayStrip';
import ErrorState from '../../components/ui/ErrorState';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import SlotGrid, { type SlotGridGroup } from '../../components/ui/SlotGrid';
import { colors } from '../../constants/colors';
import { elevation, layout, radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { loadRescheduleSlots, rescheduleDays, rescheduleInitialDay, type RescheduleTarget } from '../../lib/bookingReschedule';
import { usePublicWorkLocations, workingDaysOf } from '../../lib/workingDays';
import { formatBookingDateLabel, formatShortMonth } from '../booking/bookingFormat';
import { groupSlotsByPartOfDay } from '../booking/BookingStep5Time';

type Props = {
    visible: boolean;
    target: RescheduleTarget;
    timeZone?: string | null;
    isSubmitting: boolean;
    onClose: () => void;
    onConfirm: (startAt: string) => void;
};

/** A day and a free start of the same master; the booking keeps its staff, branch and services. */
export function RescheduleSheet({ visible, target, timeZone, isSubmitting, onClose, onConfirm }: Props) {
    const { t, locale } = useLanguage();
    const tz = resolveBusinessTimeZone(timeZone);
    const days = useMemo(() => rescheduleDays(tz), [tz]);
    // The master's working days at the booking's branch (when the server knows them all).
    const workLocations = usePublicWorkLocations(visible ? target.bizId : null, days[0], days[days.length - 1]);
    const workingDays = useMemo(
        () => workingDaysOf(workLocations.data, { branchId: target.branchId, staffIds: [target.staffId] }),
        [workLocations.data, target.branchId, target.staffId],
    );
    const bookingDay = formatInTimeZone(new Date(target.startAt), tz, 'yyyy-MM-dd');
    // Until a day is tapped the picker follows the booking's day / the next working day, also
    // once the working days arrive.
    const [chosenDay, setChosenDay] = useState<string | null>(null);
    const day = chosenDay ?? rescheduleInitialDay(days, bookingDay, workingDays);
    const setDay = setChosenDay;
    const [selected, setSelected] = useState<string | null>(null);

    const slotsQuery = useQuery({
        queryKey: ['reschedule-slots', target.bizId, target.staffId, target.branchId, target.startAt, target.endAt, day],
        queryFn: () => loadRescheduleSlots(target, day),
        enabled: visible,
        staleTime: 0,
    });
    const slots = slotsQuery.data ?? [];

    // The booking flow's day strip and slot grid (client design §4.4): days off struck through, times by part of day.
    const dayItems: DayStripItem[] = useMemo(() => days.map((value, index) => {
        const label = formatBookingDateLabel(value, locale);
        const available = !workingDays || workingDays.has(value);
        const name = `${label.weekday}, ${label.dayMonth}`;
        return {
            key: value,
            weekday: label.weekday,
            day: String(label.day),
            month: index === 0 || label.day === 1 ? formatShortMonth(value, locale) : undefined,
            available,
            accessibilityLabel: available ? name : t('booking.time.dayUnavailable', { day: name }),
        };
    }), [days, workingDays, locale, t]);
    const parts = groupSlotsByPartOfDay(slots, tz);
    const groups: SlotGridGroup[] = (['morning', 'afternoon', 'evening'] as const)
        .filter((part) => parts[part].length > 0)
        .map((part) => ({
            key: part,
            label: t(`booking.time.${part}`),
            slots: parts[part].map((slot) => ({ key: slot.start_at, label: formatTimeSlot(slot.start_at, tz) })),
        }));

    return (
        <Modal visible={visible} animationType="slide" transparent onRequestClose={() => { if (!isSubmitting) onClose(); }}>
            <View style={styles.backdrop}>
                <View style={styles.sheet} testID="reschedule-sheet">
                    <View style={styles.grabber} />
                    <Text style={styles.title}>{t('cabinet.details.rescheduleTitle')}</Text>
                    <Text style={styles.hint}>{t('cabinet.details.rescheduleHint')}</Text>

                    <Text style={styles.label}>{t('cabinet.details.rescheduleDay')}</Text>
                    <DayStrip
                        days={dayItems}
                        value={day}
                        onChange={(value) => { setDay(value); setSelected(null); }}
                        accessibilityLabel={t('cabinet.details.rescheduleDay')}
                        testID="reschedule-day"
                    />

                    <Text style={styles.label}>{t('cabinet.details.rescheduleTime')}</Text>
                    <ScrollView style={styles.slotsScroll} contentContainerStyle={styles.slotsContent}>
                        {slotsQuery.isLoading ? (
                            <View style={styles.skeletonGrid} accessibilityLabel={t('cabinet.details.rescheduleLoading')} testID="reschedule-loading">
                                {[0, 1, 2, 3, 4, 5, 6, 7].map((index) => (
                                    <View key={index} style={styles.skeletonCell}>
                                        <SkeletonBlock height={44} radius={radii.md} />
                                    </View>
                                ))}
                            </View>
                        ) : slotsQuery.isError ? (
                            <ErrorState
                                compact
                                title={t('cabinet.details.rescheduleLoadError')}
                                retryLabel={t('cabinet.ui.retry')}
                                onRetry={() => void slotsQuery.refetch()}
                                testID="reschedule-error"
                            />
                        ) : slots.length === 0 ? (
                            <Text style={styles.muted}>{t('cabinet.details.rescheduleEmpty')}</Text>
                        ) : (
                            <SlotGrid groups={groups} value={selected} onChange={setSelected} testID="reschedule-slot" />
                        )}
                    </ScrollView>

                    <View style={styles.actions}>
                        <View style={styles.action}>
                            <Button
                                title={t('cabinet.details.rescheduleKeep')}
                                variant="outline"
                                onPress={onClose}
                                disabled={isSubmitting}
                                fullWidth
                            />
                        </View>
                        <View style={styles.action}>
                            <Button
                                title={t('cabinet.details.rescheduleConfirm')}
                                onPress={() => { if (selected) onConfirm(selected); }}
                                disabled={!selected || isSubmitting}
                                loading={isSubmitting}
                                fullWidth
                            />
                        </View>
                    </View>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.surface.overlay },
    sheet: {
        maxHeight: '85%',
        backgroundColor: colors.surface.card,
        borderTopLeftRadius: radii.xxl,
        borderTopRightRadius: radii.xxl,
        paddingHorizontal: layout.gutter,
        paddingTop: space.sm,
        paddingBottom: space.xxl,
        gap: space.sm,
        ...elevation.floating,
    },
    grabber: {
        alignSelf: 'center',
        width: 36,
        height: 4,
        borderRadius: radii.pill,
        backgroundColor: colors.border.strong,
        marginBottom: space.sm,
    },
    title: { ...typeScale.title, color: colors.text.primary },
    hint: { ...typeScale.callout, fontWeight: '400', color: colors.text.secondary, marginBottom: space.xs },
    label: { ...typeScale.overline, color: colors.text.tertiary, marginTop: space.md },
    slotsScroll: { maxHeight: 300 },
    slotsContent: { paddingVertical: space.xs },
    skeletonGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.sm },
    skeletonCell: { width: '25%', paddingRight: space.sm },
    muted: { ...typeScale.callout, fontWeight: '400', color: colors.text.secondary },
    actions: { flexDirection: 'row', gap: space.md, marginTop: space.lg },
    action: { flex: 1 },
});
